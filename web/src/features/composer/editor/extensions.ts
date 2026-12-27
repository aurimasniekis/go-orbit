import { acceptCompletion, autocompletion, closeCompletion, moveCompletionSelection, selectedCompletion, startCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, invertedEffects } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { EditorState, Facet, Prec, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder, tooltips, type DecorationSet } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import type { LabelKey } from '../api'
import { labelDisplay } from '../chips'
import { analyse } from '../create'

/**
 * CodeMirror setup for the composer: Markdown with the first line styled as
 * the title, inline token marks coloured by kind (label values by their own
 * colour), a date phrase mark, and autocomplete for label keys and values,
 * #tags and @mentions. Colours come from the design tokens only.
 */

// ---- Context the decorations read -------------------------------------------

export interface ComposerContext {
  labelKeys: () => LabelKey[] | undefined
  dismissedDates: () => readonly string[]
  now: () => Date
  /** Whether "every …" is read (not for a note). */
  repeats?: () => boolean
}

const defaultContext: ComposerContext = { labelKeys: () => undefined, dismissedDates: () => [], now: () => new Date() }

export const composerContext = Facet.define<ComposerContext, ComposerContext>({ combine: (v) => v[0] ?? defaultContext })

/** Dispatch to recompute marks when context changes (label keys loaded, a date dismissed). */
export const refreshMarks = StateEffect.define<null>()

/** The Task/Note choice of the draft: what the user picked and what the view showed. */
export interface KindChoice {
  kind?: 'task' | 'note'
  viewKind?: 'task' | 'note'
}

/** An edit that also changes the Task/Note choice (a prefill); undo and redo carry the choice with the text. */
export const kindChoice = StateEffect.define<{ from: KindChoice; to: KindChoice }>()

const kindHistory = invertedEffects.of((tr) =>
  tr.effects.flatMap((e) => (e.is(kindChoice) ? [kindChoice.of({ from: e.value.to, to: e.value.from })] : [])),
)

const titleLine = Decoration.line({ class: 'cm-title-line' })

function buildMarks(state: EditorState): DecorationSet {
  const ctx = state.facet(composerContext)
  const text = state.doc.toString()
  const a = analyse(text, ctx.now(), ctx.dismissedDates(), ctx.repeats?.() ?? true)
  const marks: { from: number; to: number; deco: Decoration }[] = []
  const keys = ctx.labelKeys()
  for (const tok of a.parsed.tokens) {
    let cls = `cm-tok cm-tok-${tok.kind}`
    if (tok.kind === 'label') {
      const d = labelDisplay(tok.key!, tok.value, keys)
      cls += ` cm-tone-${d.known ? d.tone : 'label'}`
    }
    marks.push({ from: tok.start, to: tok.end, deco: Decoration.mark({ class: cls, attributes: { 'data-token': tok.kind } }) })
  }
  if (a.date) marks.push({ from: a.date.start, to: a.date.end, deco: Decoration.mark({ class: 'cm-tok cm-tok-date', attributes: { 'data-token': 'date' } }) })
  if (a.repeat) marks.push({ from: a.repeat.start, to: a.repeat.end, deco: Decoration.mark({ class: 'cm-tok cm-tok-date', attributes: { 'data-token': 'repeat' } }) })
  if (a.until) marks.push({ from: a.until.start, to: a.until.end, deco: Decoration.mark({ class: 'cm-tok cm-tok-date', attributes: { 'data-token': 'until' } }) })
  marks.sort((x, y) => x.from - y.from)
  const b = new RangeSetBuilder<Decoration>()
  b.add(0, 0, titleLine)
  for (const m of marks) b.add(m.from, m.to, m.deco)
  return b.finish()
}

const marksField = StateField.define<DecorationSet>({
  create: buildMarks,
  update(deco, tr) {
    if (tr.docChanged || tr.effects.some((e) => e.is(refreshMarks))) return buildMarks(tr.state)
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// ---- Theme --------------------------------------------------------------------

const tone = (name: string) => ({
  color: `var(--accent-${name}-fg)`,
  backgroundColor: `var(--accent-${name}-bg)`,
})

const theme = EditorView.theme({
  '&': { color: 'var(--text-primary)', backgroundColor: 'transparent', fontSize: '14px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-sans)', lineHeight: '22px', overflowX: 'hidden' },
  '.cm-content': { padding: '0', caretColor: 'var(--accent-primary-fg)', minHeight: '88px' },
  '.cm-line': { padding: '0' },
  '.cm-title-line': { fontSize: '16px', lineHeight: '26px', fontWeight: '600', letterSpacing: '-0.01em', paddingBottom: '2px' },
  '.cm-placeholder': { color: 'var(--text-muted)', fontWeight: '500' },
  '.cm-cursor': { borderLeftColor: 'var(--accent-primary-fg)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-primary-bg)' },
  '.cm-tok': { borderRadius: '4px', padding: '1px 2px', margin: '0 -1px', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' },
  '.cm-tok-tag': tone('location'),
  '.cm-tok-mention': tone('primary'),
  '.cm-tone-label': tone('mcp'),
  '.cm-tone-primary': tone('primary'),
  '.cm-tone-time': tone('time'),
  '.cm-tone-location': tone('location'),
  '.cm-tone-urgent': tone('urgent'),
  '.cm-tone-mcp': tone('mcp'),
  '.cm-tone-neutral': { color: 'var(--text-secondary)', backgroundColor: 'var(--bg-elevated)' },
  '.cm-tok-url': { color: 'var(--accent-primary-fg)', textDecoration: 'underline', textDecorationColor: 'var(--border-strong)', textUnderlineOffset: '3px', padding: '0', margin: '0' },
  '.cm-tok-date': { color: 'var(--accent-time-fg)', backgroundColor: 'transparent', textDecoration: 'underline dotted', textDecorationColor: 'var(--accent-time)', textUnderlineOffset: '4px', padding: '0', margin: '0' },
  // Autocomplete popup, styled like the app's menus.
  '.cm-tooltip': { border: 'none', backgroundColor: 'transparent' },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: 'var(--bg-elevated)',
    borderRadius: '8px',
    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45), 0 0 0 1px var(--border-default)',
    padding: '4px',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-sans)', maxHeight: '15rem', minWidth: '13rem', maxWidth: 'min(22rem, 80vw)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0 8px',
    height: '32px',
    borderRadius: '6px',
    color: 'var(--text-secondary)',
    fontSize: '13px',
    lineHeight: '32px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--bg-elevated-hover)', color: 'var(--text-primary)' },
  '.cm-completionLabel': { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--text-primary)', fontWeight: '600' },
  '.cm-completionDetail': { marginLeft: 'auto', fontStyle: 'normal', color: 'var(--text-muted)', fontSize: '12px' },
  '.cm-completion-swatch': { width: '6px', height: '6px', borderRadius: '9999px', flexShrink: '0', backgroundColor: 'var(--text-secondary)' },
  '.cm-completion-swatch[data-tone=primary]': { backgroundColor: 'var(--accent-primary)' },
  '.cm-completion-swatch[data-tone=time]': { backgroundColor: 'var(--accent-time)' },
  '.cm-completion-swatch[data-tone=location]': { backgroundColor: 'var(--accent-location)' },
  '.cm-completion-swatch[data-tone=urgent]': { backgroundColor: 'var(--accent-urgent)' },
  '.cm-completion-swatch[data-tone=mcp]': { backgroundColor: 'var(--accent-mcp)' },
})

const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '600', color: 'var(--text-primary)' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.monospace, fontFamily: 'var(--font-mono)', fontSize: '13px', color: 'var(--accent-mcp-fg)' },
  { tag: t.link, color: 'var(--accent-primary-fg)' },
  { tag: t.url, color: 'var(--accent-primary-fg)' },
  { tag: t.quote, color: 'var(--text-secondary)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.list, t.meta], color: 'var(--text-muted)' },
])

// ---- Autocomplete -------------------------------------------------------------

export interface CompletionDeps {
  labelKeys: () => LabelKey[] | undefined
  tags: (prefix: string, signal: AbortSignal) => Promise<{ tag: string; count: number }[]>
  mentions: (prefix: string, signal: AbortSignal) => Promise<{ handle: string; count: number }[]>
}

const BOUNDARY = `(?:^|[\\s([{<"'])`
const TAG_BEFORE = new RegExp(`${BOUNDARY}#([A-Za-z0-9][A-Za-z0-9_-]*)?$`)
const MENTION_BEFORE = new RegExp(`${BOUNDARY}@([A-Za-z0-9_][A-Za-z0-9_.-]*)?$`)
const VALUE_BEFORE = new RegExp(`${BOUNDARY}([a-z][a-z0-9_]{0,31})=("?)([^\\s"=]*)$`)
const KEY_BEFORE = new RegExp(`${BOUNDARY}([a-z][a-z0-9_]{0,31})$`)

function inCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (/Code|CodeText|CodeBlock/.test(n.name)) return true
  }
  return false
}

/** spaceAfter adds a space unless one already follows, so typing continues naturally. */
function spaceAfter(view: EditorView, to: number) {
  const next = view.state.sliceDoc(to, to + 1)
  return next && /\s/.test(next) ? '' : ' '
}

function applyToken(text: string): Completion['apply'] {
  return (view, _c, from, to) => {
    const insert = text + spaceAfter(view, to)
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' })
  }
}

function quoteValue(v: string) {
  return /\s/.test(v) ? `"${v.replace(/"/g, '')}"` : v
}

export function tokenCompletions(deps: CompletionDeps): CompletionSource {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const line = ctx.state.doc.lineAt(ctx.pos)
    const before = line.text.slice(0, ctx.pos - line.from)
    if (inCode(ctx.state, ctx.pos)) return null

    let m = TAG_BEFORE.exec(before)
    if (m) {
      const prefix = m[1] ?? ''
      const ac = new AbortController()
      ctx.addEventListener('abort', () => ac.abort())
      const items = await deps.tags(prefix, ac.signal).catch(() => [])
      if (ctx.aborted || !items.length) return null
      return {
        from: ctx.pos - prefix.length - 1,
        options: items.map((x) => ({ label: `#${x.tag}`, detail: String(x.count), type: 'tag', apply: applyToken(`#${x.tag}`) })),
        validFor: /^#[A-Za-z0-9_-]*$/,
      }
    }

    m = MENTION_BEFORE.exec(before)
    if (m) {
      const prefix = m[1] ?? ''
      const ac = new AbortController()
      ctx.addEventListener('abort', () => ac.abort())
      const items = await deps.mentions(prefix, ac.signal).catch(() => [])
      if (ctx.aborted || !items.length) return null
      return {
        from: ctx.pos - prefix.length - 1,
        options: items.map((x) => ({ label: `@${x.handle}`, detail: String(x.count), type: 'mention', apply: applyToken(`@${x.handle}`) })),
        validFor: /^@[A-Za-z0-9_.-]*$/,
      }
    }

    const keys = deps.labelKeys() ?? []
    m = VALUE_BEFORE.exec(before)
    if (m) {
      const key = keys.find((k) => k.key === m![1])
      if (!key) return null
      const typed = (m[2] ?? '') + (m[3] ?? '')
      const seen = new Set<string>()
      const options: Completion[] = []
      for (const v of key.values ?? []) {
        seen.add(v.value)
        const d = labelDisplay(key.key, v.value, keys)
        options.push({ label: quoteValue(v.value), displayLabel: v.value, detail: d.text !== v.value ? d.text : undefined, type: `label-value tone-${d.tone}`, apply: applyToken(quoteValue(v.value)), boost: 1 })
      }
      for (const v of key.known_values ?? []) {
        if (seen.has(v.value)) continue
        options.push({ label: quoteValue(v.value), displayLabel: v.value, detail: String(v.count), type: 'label-value tone-neutral', apply: applyToken(quoteValue(v.value)) })
      }
      if (!options.length) return null
      return { from: ctx.pos - typed.length, options, validFor: /^"?[^\s"=]*$/ }
    }

    m = KEY_BEFORE.exec(before)
    if (m) {
      const word = m[1]!
      if (!ctx.explicit && word.length < 2) return null
      const matches = keys.filter((k) => k.key.startsWith(word) && k.key !== word)
      if (!matches.length) return null
      return {
        from: ctx.pos - word.length,
        options: matches.map((k) => ({
          label: `${k.key}=`,
          detail: k.name,
          type: 'label-key',
          apply: (view: EditorView, _c: Completion, from: number, to: number) => {
            view.dispatch({ changes: { from, to, insert: `${k.key}=` }, selection: { anchor: from + k.key.length + 1 }, userEvent: 'input.complete' })
            startCompletion(view)
          },
        })),
        validFor: /^[a-z][a-z0-9_]*$/,
      }
    }
    return null
  }
}

/**
 * Enter accepts tag, mention and value suggestions; label keys pop up while
 * typing ordinary words, so Enter keeps its newline there and Tab accepts.
 */
const acceptOnEnter = (view: EditorView) => {
  const c = selectedCompletion(view.state)
  if (!c || c.type === 'label-key') return false
  return acceptCompletion(view)
}

const completionKeys = Prec.highest(
  keymap.of([
    { key: 'ArrowDown', run: moveCompletionSelection(true) },
    { key: 'ArrowUp', run: moveCompletionSelection(false) },
    { key: 'PageDown', run: moveCompletionSelection(true, 'page') },
    { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
    { key: 'Tab', run: acceptCompletion },
    { key: 'Enter', run: acceptOnEnter },
    { key: 'Escape', run: closeCompletion },
  ]),
)

// ---- Assembly -----------------------------------------------------------------

export interface ComposerExtensionsOptions {
  context: ComposerContext
  completions: CompletionDeps
  onSubmit: (keepOpen: boolean) => boolean
  onFiles: (files: File[]) => void
  placeholderText?: string
  ariaLabel?: string
  describedBy?: string
}

function filesOf(list: FileList | null | undefined): File[] {
  return list ? Array.from(list) : []
}

/** Space the completion popup may use: the visual viewport, so it never hides under the iOS keyboard. */
function tooltipSpace(view: EditorView) {
  const vv = window.visualViewport
  if (!vv) return view.dom.ownerDocument.documentElement.getBoundingClientRect()
  return { top: vv.offsetTop, left: vv.offsetLeft, bottom: vv.offsetTop + vv.height, right: vv.offsetLeft + vv.width }
}

export function composerExtensions(o: ComposerExtensionsOptions): Extension[] {
  return [
    composerContext.of(o.context),
    kindHistory,
    Prec.highest(
      keymap.of([
        // ⌘↵ and Ctrl+↵ on every platform, so it works whatever the keyboard reports.
        // CodeMirror's "Mod" is Ctrl everywhere except where navigator.platform says Mac, and
        // iPhone reports "iPhone", so ⌘ is bound explicitly to match isApplePlatform().
        { key: 'Meta-Enter', run: () => o.onSubmit(false), preventDefault: true },
        { key: 'Ctrl-Enter', run: () => o.onSubmit(false), preventDefault: true },
        { key: 'Shift-Meta-Enter', run: () => o.onSubmit(true), preventDefault: true },
        { key: 'Shift-Ctrl-Enter', run: () => o.onSubmit(true), preventDefault: true },
      ]),
    ),
    completionKeys,
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(highlight),
    marksField,
    autocompletion({
      override: [tokenCompletions(o.completions)],
      defaultKeymap: false,
      icons: false,
      closeOnBlur: true,
      addToOptions: [
        {
          render: (c) => {
            if (!c.type?.startsWith('label-value')) return null
            const el = document.createElement('span')
            el.className = 'cm-completion-swatch'
            el.dataset.tone = (c.type.split(' ')[1] ?? 'tone-neutral').replace('tone-', '')
            el.setAttribute('aria-hidden', 'true')
            return el
          },
          position: 20,
        },
      ],
    }),
    tooltips({ position: 'fixed', tooltipSpace }),
    placeholder(o.placeholderText ?? 'Capture anything…'),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({
      'aria-label': o.ariaLabel ?? 'Item text',
      ...(o.describedBy ? { 'aria-describedby': o.describedBy } : {}),
      autocapitalize: 'sentences',
      autocorrect: 'on',
      spellcheck: 'true',
      enterkeyhint: 'enter',
    }),
    EditorView.domEventHandlers({
      paste(e) {
        const f = filesOf(e.clipboardData?.files)
        if (!f.length) return false
        e.preventDefault()
        o.onFiles(f)
        return true
      },
      drop(e) {
        const f = filesOf(e.dataTransfer?.files)
        if (!f.length) return false
        e.preventDefault()
        o.onFiles(f)
        return true
      },
    }),
    theme,
  ]
}
