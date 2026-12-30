import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function stabilizeStreamingMarkdown(text: string): string {
  let out = text;

  // Close unclosed triple-backtick fenced code block
  const fenceMatches = out.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    out += '\n```';
  }

  // Close unclosed bold marker ** when not inside an unclosed fence
  const outsideFences = out.replace(/```[\s\S]*?```/g, '');
  const boldMatches = outsideFences.match(/\*\*/g);
  if (boldMatches && boldMatches.length % 2 === 1) {
    out += '**';
  }

  return out;
}

interface StreamMarkdownProps {
  text: string;
  streaming: boolean;
}

export const StreamMarkdown: React.FC<StreamMarkdownProps> = React.memo(
  ({ text, streaming }) => {
    const content = useMemo(
      () => (streaming ? stabilizeStreamingMarkdown(text) : text),
      [text, streaming]
    );

    if (!content && streaming) {
      return <span className="stream-caret" />;
    }

    return (
      <div className="md-prose">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children, ...props }) => (
              <a
                {...props}
                href={href}
                onClick={(e) => {
                  if (href) {
                    e.preventDefault();
                    void window.llai.openExternalUrl(href);
                  }
                }}
              >
                {children}
              </a>
            ),
          }}
        >
          {content}
        </ReactMarkdown>
        {streaming && <span className="stream-caret" />}
      </div>
    );
  }
);

StreamMarkdown.displayName = 'StreamMarkdown';
