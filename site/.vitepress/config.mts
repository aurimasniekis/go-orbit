// Adapted from SpaceMan site/.vitepress/config.mts (Apache-2.0, same author).
import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

const repo = 'https://github.com/aurimasniekis/go-orbit';
const terraformRepo = 'https://github.com/aurimasniekis/terraform-provider-orbit';

// The pages of ../docs are included into site pages (<!--@include: ...-->), not copied. They link to each other with
// relative paths (composer.md, ../contracts/parse.md); these tables say which site page holds each of them.
const guidePages: Record<string, string> = {
  demo: '/guide/try-locally',
  composer: '/guide/capture',
  views: '/guide/views',
  filters: '/guide/filters',
  reminders: '/guide/reminders',
  repeating: '/guide/repeating',
  mcp: '/guide/mcp',
  webhooks: '/guide/people-and-bots',
  pulse: '/guide/pulse',
  calendar: '/guide/calendar',
  trash: '/guide/trash',
  telegram: '/guide/telegram',
  'pwa-ios': '/guide/ios',
  install: '/operators/install',
  configuration: '/operators/configuration',
  security: '/operators/security',
  backup: '/operators/backup',
  upgrade: '/operators/upgrade',
  terraform: '/operators/terraform',
};
const contractPages: Record<string, string> = {
  'core-api': '/reference/contracts/core-api',
  parse: '/reference/capture-grammar',
  notifications: '/reference/contracts/notifications',
  people: '/reference/contracts/people',
  pulse: '/reference/contracts/pulse',
  calendar: '/reference/contracts/calendar',
  oauth: '/reference/contracts/oauth',
  events: '/reference/events',
};
const referencePages: Record<string, string> = {
  'mcp-tools': '/reference/mcp-tools',
  'keyboard-shortcuts': '/reference/keyboard-shortcuts',
};

// rewriteDocLink maps a relative link written for the repository to its place on the site, or returns undefined to
// leave the link alone. Site pages themselves link with absolute paths (/guide/views), which never match.
export function rewriteDocLink(href: string): string | undefined {
  if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href)) return undefined;
  const [, rawPath, hash = ''] = href.match(/^([^#]*)(#.*)?$/)!;
  const path = rawPath.replace(/^\.\//, '');

  const tf = path.match(/^(?:\.\.\/)+terraform-provider-orbit\/(.+)$/);
  if (tf) return `${terraformRepo}/blob/main/${tf[1]}${hash}`;

  let m = path.match(/^(?:\.\.\/)?contracts\/([a-z0-9-]+)\.md$/);
  if (m && contractPages[m[1]]) return contractPages[m[1]] + hash;
  m = path.match(/^(?:\.\.\/)?reference\/([a-z0-9-]+)\.md$/);
  if (m && referencePages[m[1]]) return referencePages[m[1]] + hash;
  m = path.match(/^(?:(?:\.\.\/)?guides\/)?([a-z0-9-]+)\.md$/);
  if (m && guidePages[m[1]]) return guidePages[m[1]] + hash;

  if (/^(?:\.\.\/)?DECISIONS\.md$/.test(path)) return '/development/decisions' + hash;
  if (/^(?:\.\.\/)*README\.md$/.test(path)) {
    return hash === '#known-limits' ? '/reference/limits' : `${repo}/blob/main/README.md${hash}`;
  }
  m = path.match(/^(?:\.\.\/)?(design\/[A-Za-z0-9-]+\.md)$/);
  if (m) return `${repo}/blob/main/docs/${m[1]}${hash}`;
  // A file of the repository outside docs/ (../../orbit.example.yaml from docs/guides/).
  m = path.match(/^\.\.\/\.\.\/([A-Za-z0-9_./-]+)$/);
  if (m) return `${repo}/blob/main/${m[1]}${hash}`;
  return undefined;
}

// The guides in ../docs show screenshots as plain images, so that they also render on GitHub:
//   ![alt](../../site/public/screenshots/today.png "caption")
//   <img src="../../site/public/screenshots/phone-today.png" alt="alt" title="caption" width="260">
// On the site both forms become the <Shot> component (theme/Shot.vue), which serves the file from public/.
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const shot = (name: string, alt: string, caption?: string) =>
  `<Shot name="${name}" alt="${attr(alt)}"${caption ? ` caption="${attr(caption)}"` : ''} />`;
export function shotsFromImages(src: string): string {
  return src
    .replace(
      /!\[([^\]]*)\]\((?:\.\.\/)*site\/public\/screenshots\/([a-z0-9-]+)\.png(?:\s+"([^"]*)")?\)/g,
      (_, alt, name, caption) => shot(name, alt, caption),
    )
    .replace(/<img\s+src="(?:\.\.\/)*site\/public\/screenshots\/([a-z0-9-]+)\.png"([^>]*)>/g, (_, name, rest) =>
      shot(name, rest.match(/\balt="([^"]*)"/)?.[1] ?? '', rest.match(/\btitle="([^"]*)"/)?.[1]),
    );
}

export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const inlineTags = new Set([
  'a', 'abbr', 'b', 'badge', 'br', 'code', 'del', 'em', 'i', 'img', 'ins', 'kbd', 'mark', 's', 'shot', 'small',
  'span', 'strong', 'sub', 'sup', 'u', 'wbr',
]);

export default withMermaid(
  defineConfig({
    title: 'Orbit',
    description:
      'A personal life-capture app: tasks, reminders, groceries, travel plans, notes and ideas in one Go binary, with an MCP server that can do everything the web UI can.',
    lang: 'en-US',
    // GitHub Pages project site: https://aurimasniekis.github.io/go-orbit/
    base: '/go-orbit/',
    cleanUrls: true,
    lastUpdated: false,
    srcExclude: ['README.md'],
    head: [
      ['link', { rel: 'icon', type: 'image/svg+xml', href: '/go-orbit/logo.svg' }],
      ['meta', { name: 'theme-color', content: '#0F1115' }],
    ],
    // Orbit is dark only (docs/design/DESIGN.md), and so is this site: no theme switch.
    appearance: 'force-dark',
    markdown: {
      theme: 'github-dark-default',
      // Heading anchors as GitHub makes them, so a link such as filters.md#missing-values-and- or mcp.md#find_items
      // in ../docs resolves both in the repository and here.
      // Shiki has no Caddyfile grammar. This small one marks comments, so the reverse-proxy example in the install
      // guide builds without a warning.
      languages: [
        {
          name: 'caddyfile',
          scopeName: 'source.caddyfile',
          patterns: [{ name: 'comment.line.number-sign.caddyfile', match: '#.*$' }],
          repository: {},
        },
      ],
      anchor: { slugify: githubSlug },
      toc: { slugify: githubSlug },
      config: (md) => {
        md.core.ruler.before('normalize', 'orbit-shots', (state) => {
          state.src = shotsFromImages(state.src);
        });
        // Generated pages (docs/reference/mcp-tools.md) hold placeholders such as labels.<key> outside code. They
        // are not HTML: show them as text instead of handing Vue an unknown, unclosed element.
        md.renderer.rules.html_inline = (tokens, idx) => {
          const content = tokens[idx].content;
          const tag = content.match(/^<\/?([A-Za-z][\w-]*)/)?.[1].toLowerCase();
          return tag && !inlineTags.has(tag) ? md.utils.escapeHtml(content) : content;
        };
        // Inline code may wrap after _ . / and : so a long key, variable or path does not force a table wider than
        // the page. <wbr> adds no character, so copying the text is unchanged.
        const codeInline = md.renderer.rules.code_inline!;
        md.renderer.rules.code_inline = (tokens, idx, options, env, self) =>
          codeInline(tokens, idx, options, env, self).replace(
            /(<code[^>]*>)([\s\S]*?)(<\/code>)/,
            (_m, open, body, close) => open + body.replace(/([_./:])(?=[A-Za-z0-9{<&])/g, '$1<wbr>') + close,
          );
        const original = md.renderer.rules.link_open!;
        md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
          const href = tokens[idx].attrGet('href');
          const target = href ? rewriteDocLink(href) : undefined;
          if (target) tokens[idx].attrSet('href', target);
          return original(tokens, idx, options, env, self);
        };
      },
    },
    // Mermaid is one large chunk, loaded only by the pages that draw a diagram.
    vite: { build: { chunkSizeWarningLimit: 4000 } },
    mermaid: {
      theme: 'base',
      themeVariables: {
        darkMode: true,
        background: '#0F1115',
        primaryColor: '#212632',
        primaryTextColor: '#F3F4F6',
        primaryBorderColor: '#6366F1',
        secondaryColor: '#161920',
        tertiaryColor: '#161920',
        lineColor: '#9CA3AF',
        textColor: '#F3F4F6',
        mainBkg: '#212632',
        nodeBorder: '#6366F1',
        clusterBkg: '#161920',
        clusterBorder: '#3A404D',
        edgeLabelBackground: '#161920',
        actorBkg: '#212632',
        actorBorder: '#6366F1',
        actorTextColor: '#F3F4F6',
        signalColor: '#9CA3AF',
        signalTextColor: '#F3F4F6',
        labelBoxBkgColor: '#161920',
        labelTextColor: '#F3F4F6',
        noteBkgColor: '#161920',
        noteTextColor: '#F3F4F6',
        noteBorderColor: '#3A404D',
        // A system font: Mermaid measures labels before a web font has loaded, which cuts them off.
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      },
    },
    themeConfig: {
      logo: { src: '/logo.svg', alt: '' },
      nav: [
        { text: 'Guide', link: '/guide/what-is-orbit' },
        { text: 'Operators', link: '/operators/install' },
        { text: 'Reference', link: '/reference/api' },
        { text: 'Development', link: '/development/testing' },
      ],
      sidebar: [
        {
          text: 'Guide',
          items: [
            { text: 'What is Orbit?', link: '/guide/what-is-orbit' },
            { text: 'Concepts', link: '/guide/concepts' },
            { text: 'Try it locally', link: '/guide/try-locally' },
            { text: 'Capturing and the composer', link: '/guide/capture' },
            { text: 'Views and layouts', link: '/guide/views' },
            { text: 'Filters', link: '/guide/filters' },
            { text: 'Reminders and notifications', link: '/guide/reminders' },
            { text: 'Repeating items', link: '/guide/repeating' },
            { text: 'MCP for assistants', link: '/guide/mcp' },
            { text: 'People and webhook bots', link: '/guide/people-and-bots' },
            { text: 'Pulse events and rules', link: '/guide/pulse' },
            { text: 'Calendar', link: '/guide/calendar' },
            { text: 'Trash', link: '/guide/trash' },
            { text: 'Telegram', link: '/guide/telegram' },
            { text: 'Orbit on an iPhone', link: '/guide/ios' },
          ],
        },
        {
          text: 'Operators',
          items: [
            { text: 'Installation', link: '/operators/install' },
            { text: 'Configuration', link: '/operators/configuration' },
            { text: 'Security', link: '/operators/security' },
            { text: 'Backup and restore', link: '/operators/backup' },
            { text: 'Upgrading', link: '/operators/upgrade' },
            { text: 'Terraform', link: '/operators/terraform' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'HTTP API', link: '/reference/api' },
            { text: 'MCP tools', link: '/reference/mcp-tools' },
            { text: 'Configuration keys', link: '/reference/configuration' },
            { text: 'Events', link: '/reference/events' },
            { text: 'Filter language', link: '/reference/filter-language' },
            { text: 'Capture grammar', link: '/reference/capture-grammar' },
            { text: 'Keyboard shortcuts', link: '/reference/keyboard-shortcuts' },
            { text: 'Known limits', link: '/reference/limits' },
            {
              text: 'Contracts',
              collapsed: true,
              items: [
                { text: 'Core API', link: '/reference/contracts/core-api' },
                { text: 'Reminders and notifications', link: '/reference/contracts/notifications' },
                { text: 'People and webhooks', link: '/reference/contracts/people' },
                { text: 'Pulse rules', link: '/reference/contracts/pulse' },
                { text: 'Calendar', link: '/reference/contracts/calendar' },
                { text: 'OAuth for MCP apps', link: '/reference/contracts/oauth' },
              ],
            },
          ],
        },
        {
          text: 'Development',
          items: [
            { text: 'Building and testing', link: '/development/testing' },
            { text: 'Decisions', link: '/development/decisions' },
            { text: 'Publishing the site', link: '/development/publishing' },
            { text: 'Release notes', link: '/development/changelog' },
          ],
        },
      ],
      outline: { level: [2, 3] },
      socialLinks: [{ icon: 'github', link: repo }],
      search: { provider: 'local' },
      footer: { message: 'Apache-2.0', copyright: '© 2026 Aurimas Niekis' },
    },
  }),
);
