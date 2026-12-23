// one line of typed or pasted input, shared by the key prompt and /config

import { useRef, useState } from "react";
import { useInput, usePaste } from "ink";
import { parseMouse } from "./mouse";

export function useEntry({
  check,
  clearOnError = false,
  onDone,
  onClose,
}: {
  check: (value: string) => Promise<string | undefined>; // what is wrong with it
  clearOnError?: boolean; // hidden text: a second paste would join the first
  onDone: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Ink can deliver a paste and Enter before React renders again
  const valueRef = useRef("");
  const busyRef = useRef(false);
  const closed = useRef(false);

  function update(next: string) {
    if (busyRef.current) return;
    valueRef.current = next;
    setValue(next);
    setError("");
  }
  const add = (text: string) =>
    update(valueRef.current + text.replace(/[\s\x00-\x1f\x7f-\x9f]/g, ""));

  async function submit() {
    if (busyRef.current) return;
    const entered = valueRef.current;
    busyRef.current = true;
    setBusy(true);
    let problem: string | undefined;
    try {
      problem = await check(entered);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    if (closed.current) return;
    busyRef.current = false;
    setBusy(false);
    if (problem === undefined) return onDone(entered);
    if (clearOnError) update("");
    setError(problem);
  }

  usePaste(add);
  useInput((char, key) => {
    if (key.eventType === "release" || parseMouse(char)) return;
    if (key.escape || (key.ctrl && char === "c")) {
      closed.current = true;
      return onClose();
    }
    if (key.return) return void submit();
    if (key.backspace || key.delete)
      return update(valueRef.current.slice(0, -1));
    if (key.ctrl && char === "u") return update("");
    if (key.ctrl || key.meta || key.tab) return;
    // Ink leaks the terminal's reply to its kitty keyboard query as text
    if (/^\[\?\d+u$/.test(char)) return;
    add(char);
    if (char.endsWith("\r")) void submit(); // text and Enter in one chunk
  });

  return { value, busy, error };
}
