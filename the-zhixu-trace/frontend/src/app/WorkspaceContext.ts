import { createContext } from "react";
import type { Http } from "../api/http";
import type {
  Collection,
  DocumentRow,
  NoteRow,
  Session,
  Space,
  Tag,
} from "../api/contracts";

export interface Preferences {
  name: string;
  compact: boolean;
}
export interface WorkspaceContents {
  documents: DocumentRow[];
  notes: NoteRow[];
  collections: Collection[];
  tags: Tag[];
  settings: Preferences;
}
export interface WorkspaceContextValue {
  data: WorkspaceContents;
  api: Http;
  space: Space;
  spaces: Space[];
  session: Session;
  base: string;
  path: string;
  key: readonly string[];
  canWrite: boolean;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
  logout: () => Promise<void>;
  write: <T>(operation: () => Promise<T>) => Promise<T>;
  setPreferences: (preferences: Preferences) => void;
  openUpload: () => void;
  closeUpload: () => void;
  uploadOpen: boolean;
}
export const WorkspaceContext = createContext<WorkspaceContextValue | null>(
  null,
);
