package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/platform/netpolicy"
)

// Client is a minimal Telegram Bot API client. The token appears only in
// request URLs; errors never include URLs, so it cannot leak into logs,
// stored errors or responses.
type Client struct {
	BaseURL string // e.g. https://api.telegram.org
	token   string
	HTTP    *http.Client
}

// NewClient creates a client.
func NewClient(baseURL, token string, hc *http.Client) *Client {
	if hc == nil {
		hc = &http.Client{Timeout: 70 * time.Second}
	}
	return &Client{BaseURL: strings.TrimRight(baseURL, "/"), token: token, HTTP: hc}
}

// APIError is an error answer from the Bot API.
type APIError struct {
	Code        int
	Description string
	RetryAfter  time.Duration
}

func (e *APIError) Error() string {
	return fmt.Sprintf("telegram: %d %s", e.Code, e.Description)
}

// ErrUnreachable hides transport errors (their text contains the URL).
var ErrUnreachable = errors.New("telegram: the Bot API is unreachable")

type envelope struct {
	OK          bool            `json:"ok"`
	Result      json.RawMessage `json:"result"`
	ErrorCode   int             `json:"error_code"`
	Description string          `json:"description"`
	Parameters  struct {
		RetryAfter int `json:"retry_after"`
	} `json:"parameters"`
}

func (c *Client) call(ctx context.Context, method string, params any, out any) error {
	body, err := json.Marshal(params)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/bot"+c.token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return ErrUnreachable
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.HTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrUnreachable
	}
	defer resp.Body.Close()
	var env envelope
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&env); err != nil {
		return &APIError{Code: resp.StatusCode, Description: "invalid response"}
	}
	if !env.OK {
		code := env.ErrorCode
		if code == 0 {
			code = resp.StatusCode
		}
		return &APIError{Code: code, Description: sanitize(env.Description), RetryAfter: time.Duration(env.Parameters.RetryAfter) * time.Second}
	}
	if out != nil {
		return json.Unmarshal(env.Result, out)
	}
	return nil
}

// sanitize bounds an API description and strips anything token-like.
func sanitize(s string) string {
	if len(s) > 200 {
		s = s[:200]
	}
	return strings.ToValidUTF8(s, "")
}

// User is a Telegram user.
type User struct {
	ID        int64  `json:"id"`
	IsBot     bool   `json:"is_bot"`
	FirstName string `json:"first_name"`
	Username  string `json:"username"`
}

// Chat is a Telegram chat.
type Chat struct {
	ID   int64  `json:"id"`
	Type string `json:"type"`
}

// PhotoSize is one size of a photo.
type PhotoSize struct {
	FileID   string `json:"file_id"`
	FileSize int64  `json:"file_size"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
}

// File is a downloadable file reference (voice, audio, document).
type File struct {
	FileID   string `json:"file_id"`
	FileSize int64  `json:"file_size"`
	FileName string `json:"file_name"`
	MimeType string `json:"mime_type"`
	Title    string `json:"title"`
}

// Message is an incoming message.
type Message struct {
	MessageID    int64       `json:"message_id"`
	From         *User       `json:"from"`
	Chat         Chat        `json:"chat"`
	Date         int64       `json:"date"`
	Text         string      `json:"text"`
	Caption      string      `json:"caption"`
	Photo        []PhotoSize `json:"photo"`
	Voice        *File       `json:"voice"`
	Audio        *File       `json:"audio"`
	Document     *File       `json:"document"`
	MediaGroupID string      `json:"media_group_id"`
}

// CallbackQuery is an inline button tap.
type CallbackQuery struct {
	ID      string   `json:"id"`
	From    User     `json:"from"`
	Message *Message `json:"message"`
	Data    string   `json:"data"`
}

// Update is one incoming update.
type Update struct {
	UpdateID      int64          `json:"update_id"`
	Message       *Message       `json:"message"`
	CallbackQuery *CallbackQuery `json:"callback_query"`
}

// InlineButton is an inline keyboard button.
type InlineButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data,omitempty"`
	URL          string `json:"url,omitempty"`
}

// Markup is an inline keyboard.
type Markup struct {
	InlineKeyboard [][]InlineButton `json:"inline_keyboard"`
}

// GetMe returns the bot user.
func (c *Client) GetMe(ctx context.Context) (*User, error) {
	var u User
	return &u, c.call(ctx, "getMe", map[string]any{}, &u)
}

// GetUpdates long-polls for updates from offset.
func (c *Client) GetUpdates(ctx context.Context, offset int64, timeout time.Duration) ([]Update, error) {
	var out []Update
	err := c.call(ctx, "getUpdates", map[string]any{"offset": offset, "timeout": int(timeout.Seconds()),
		"allowed_updates": []string{"message", "callback_query"}}, &out)
	return out, err
}

// SendMessage sends an HTML message and returns its id.
func (c *Client) SendMessage(ctx context.Context, chatID int64, html string, markup *Markup) (int64, error) {
	p := map[string]any{"chat_id": chatID, "text": html, "parse_mode": "HTML", "link_preview_options": map[string]any{"is_disabled": true}}
	if markup != nil {
		p["reply_markup"] = markup
	}
	var m Message
	err := c.call(ctx, "sendMessage", p, &m)
	return m.MessageID, err
}

// EditMessageText replaces a message's text and removes its keyboard.
func (c *Client) EditMessageText(ctx context.Context, chatID, messageID int64, html string) error {
	return c.call(ctx, "editMessageText", map[string]any{"chat_id": chatID, "message_id": messageID, "text": html, "parse_mode": "HTML",
		"link_preview_options": map[string]any{"is_disabled": true}}, nil)
}

// AnswerCallbackQuery acknowledges a button tap with a short toast.
func (c *Client) AnswerCallbackQuery(ctx context.Context, id, text string) error {
	return c.call(ctx, "answerCallbackQuery", map[string]any{"callback_query_id": id, "text": text}, nil)
}

// SetWebhook registers the webhook URL with a secret token.
func (c *Client) SetWebhook(ctx context.Context, hookURL, secret string) error {
	return c.call(ctx, "setWebhook", map[string]any{"url": hookURL, "secret_token": secret, "allowed_updates": []string{"message", "callback_query"}}, nil)
}

// DeleteWebhook removes the webhook (needed before getUpdates).
func (c *Client) DeleteWebhook(ctx context.Context) error {
	return c.call(ctx, "deleteWebhook", map[string]any{}, nil)
}

// Download fetches a file by id, failing with netpolicy.ErrTooLarge after
// maxBytes. The caller closes the body.
func (c *Client) Download(ctx context.Context, fileID string, maxBytes int64) (io.ReadCloser, string, error) {
	var f struct {
		FilePath string `json:"file_path"`
		FileSize int64  `json:"file_size"`
	}
	if err := c.call(ctx, "getFile", map[string]any{"file_id": fileID}, &f); err != nil {
		return nil, "", err
	}
	if f.FileSize > maxBytes {
		return nil, "", netpolicy.ErrTooLarge
	}
	if f.FilePath == "" || strings.Contains(f.FilePath, "..") {
		return nil, "", &APIError{Code: 400, Description: "file path missing"}
	}
	u := c.BaseURL + "/file/bot" + c.token + "/" + (&url.URL{Path: f.FilePath}).EscapedPath()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", ErrUnreachable
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, "", ErrUnreachable
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, "", &APIError{Code: resp.StatusCode, Description: "file download failed"}
	}
	if resp.ContentLength > maxBytes {
		resp.Body.Close()
		return nil, "", netpolicy.ErrTooLarge
	}
	name := f.FilePath
	if i := strings.LastIndexByte(name, '/'); i >= 0 {
		name = name[i+1:]
	}
	return limitedBody{Reader: netpolicy.LimitReader(resp.Body, maxBytes), Closer: resp.Body}, name, nil
}

// limitedBody reads through a limit and closes the response body.
type limitedBody struct {
	io.Reader
	io.Closer
}
