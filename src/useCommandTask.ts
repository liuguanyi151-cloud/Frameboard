import { useRef, useState } from "react";
import { CommandTask } from "./command-task.mjs";
const afterPaint = () =>
  new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve();
      }
    };
    const timer = setTimeout(done, 80);
    requestAnimationFrame(() => setTimeout(done, 0));
  });
export function useCommandTask() {
  const [label, setLabel] = useState("");
  const queue = useRef<CommandTask | null>(null);
  if (!queue.current) queue.current = new CommandTask(setLabel, afterPaint);
  return {
    label,
    perform: (label: string, action: () => Promise<any>) =>
      queue.current!.run(label, action),
  };
}
