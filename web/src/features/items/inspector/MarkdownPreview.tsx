import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

/** The rendered body (GFM, sanitised). Styles come from tokens through descendant utilities. */
export default function MarkdownPreview({ source, className }: { source: string; className?: string }) {
  return (
    <div
      className={cn(
        'text-body break-words text-primary',
        '[&_p]:my-0 [&_p+p]:mt-3 [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[17px] [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-semibold',
        '[&>*:first-child]:mt-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_li::marker]:text-muted',
        '[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-0 [&_.task-list-item_input]:mr-2 [&_.task-list-item_input]:align-[-2px] [&_.task-list-item_input]:accent-[var(--accent-primary)]',
        '[&_a]:text-accent-fg [&_a]:underline [&_a]:decoration-accent/40 [&_a]:underline-offset-2 hover:[&_a]:decoration-accent-fg',
        '[&_code]:rounded-xs [&_code]:bg-elevated [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[12.5px]',
        '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-subtle [&_pre]:bg-canvas [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
        '[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-strong [&_blockquote]:pl-3 [&_blockquote]:text-secondary',
        '[&_hr]:my-4 [&_hr]:border-subtle [&_table]:my-3 [&_table]:w-full [&_table]:text-[13px] [&_td]:border [&_td]:border-subtle [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-subtle [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
        '[&_img]:my-2 [&_img]:max-w-full [&_img]:rounded-md',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ node: _node, children, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          input: ({ node: _node, ...props }) => <input {...props} disabled aria-label={props.checked ? 'Done' : 'Not done'} />,
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  )
}
