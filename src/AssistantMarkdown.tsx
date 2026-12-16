import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default memo(function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="assistant-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={["img", "a"]}
        unwrapDisallowed
      >
        {text}
      </Markdown>
    </div>
  );
});
