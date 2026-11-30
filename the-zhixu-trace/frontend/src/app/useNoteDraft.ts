import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { NoteDetail, NoteText } from "../api/contracts";
import { ApiError, errorText, id } from "../api/http";
import { canRetryAfterConflict, editableFields, sameNoteText } from "../lib/noteDraft";
import { useWorkspace } from "./useWorkspace";

export function useNoteDraft(note: NoteDetail) {
  const { api, key, canWrite } = useWorkspace(),
    client = useQueryClient();
  const [draft, setDraft] = useState<NoteText>(() => editableFields(note)),
    [status, setStatus] = useState<"saved" | "pending" | "saving" | "error">(
      "saved",
    ),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState<NoteDetail | null>(null);
  const conflictingVersion = useRef<NoteDetail | null>(null);
  const latest = useRef(note),
    current = useRef(draft),
    queue = useRef(Promise.resolve(true)),
    mounted = useRef(true),
    deleting = useRef(false),
    pending = useRef(0);
  function change(changes: Partial<NoteText>) {
    const next = { ...current.current, ...changes };
    current.current = next;
    setDraft(next);
    if (!conflictingVersion.current) setStatus("pending");
  }
  function save(snapshot: NoteText) {
    pending.current++;
    const result = queue.current
      .then(async () => {
        if (deleting.current || !canWrite) return true;
        if (conflictingVersion.current) return false;
        if (sameNoteText(snapshot, latest.current)) {
          if (mounted.current && sameNoteText(snapshot, current.current)) {
            setError("");
            setStatus("saved");
          }
          return true;
        }
        if (mounted.current) {
          setStatus("saving");
          setError("");
        }
        try {
          const saved = await patchNote(snapshot);
          latest.current = saved;
          client.setQueryData([...key, "note", note.id], saved);
          void client.invalidateQueries({ queryKey: [...key, "overview"] });
          void client.invalidateQueries({ queryKey: [...key, "search"] });
          void client.invalidateQueries({ queryKey: [...key, "reader-notes"] });
          if (mounted.current && sameNoteText(snapshot, current.current))
            setStatus("saved");
          return true;
        } catch (e) {
          if (mounted.current) {
            setStatus("error");
            setError(errorText(e));
          }
          return false;
        }
      })
      .finally(() => {
        pending.current--;
      });
    queue.current = result;
    return result;
  }
  async function patchNote(snapshot: NoteText): Promise<NoteDetail> {
    const send = (revision: number) =>
      api.json<NoteDetail>("/notes/" + id(note.id), "PATCH", {
        ...editableFields(snapshot),
        revision,
      });
    try {
      return await send(latest.current.revision);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) throw e;
      const fresh = await api.json<NoteDetail>("/notes/" + id(note.id), "GET");
      if (sameNoteText(fresh, snapshot)) return fresh;
      if (!canRetryAfterConflict(fresh, latest.current)) {
        conflictingVersion.current = fresh;
        if (mounted.current) setConflict(fresh);
        throw new Error("另一处编辑已保存。请对照服务器版本，选择要保留的内容。");
      }
      latest.current = fresh;
      client.setQueryData([...key, "note", note.id], fresh);
      return send(fresh.revision);
    }
  }
  function resolveConflict(keepDraft: boolean) {
    const fresh = conflictingVersion.current;
    if (!fresh || !canWrite) return;
    latest.current = fresh;
    conflictingVersion.current = null;
    setConflict(null);
    client.setQueryData([...key, "note", note.id], fresh);
    setError("");
    if (keepDraft) {
      void save(current.current);
    } else {
      current.current = editableFields(fresh);
      setDraft(current.current);
      setStatus("saved");
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (
      note.revision > latest.current.revision &&
      sameNoteText(current.current, latest.current) &&
      !pending.current && !conflictingVersion.current
    ) {
      latest.current = note;
      current.current = editableFields(note);
      setDraft(current.current);
    }
  }, [note]);
  useEffect(() => {
    if (!canWrite || conflict) return;
    const timer = setTimeout(() => void saveRef.current(current.current), 650);
    return () => clearTimeout(timer);
  }, [draft, canWrite, conflict]);
  const dirty = () =>
    !deleting.current &&
    (pending.current > 0 || !!conflictingVersion.current || !sameNoteText(current.current, latest.current));
  useEffect(() => {
    mounted.current = true;
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      mounted.current = false;
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && dirty(),
  );
  const blockedKey = blocker.state === "blocked" ? blocker.location.key : null;
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    let active = true;
    const leave = blocker.proceed;
    async function saveBeforeLeaving() {
      while (active) {
        const ok = await saveRef.current(current.current);
        if (!ok || !active) return;
        if (!dirty()) {
          leave();
          return;
        }
      }
    }
    void saveBeforeLeaving();
    return () => {
      active = false;
    };
  }, [blockedKey]);
  async function prepareDelete() {
    deleting.current = true;
    await queue.current;
  }
  return {
    draft,
    change,
    status,
    error,
    conflict,
    resolveConflict,
    blocker,
    saveNow: () => save(current.current),
    prepareDelete,
    cancelDelete: () => {
      deleting.current = false;
    },
  };
}
