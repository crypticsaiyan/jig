import { createContext } from "react";

type Expansion = {
  isOpen: (id: string) => boolean;
  toggle?: (id: string) => void;
};

// nothing to click (screen reader, exit print): show everything
export const Expanded = createContext<Expansion>({ isOpen: () => true });
