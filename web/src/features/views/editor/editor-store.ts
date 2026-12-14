import * as React from "react";
import { Store, useSelector } from "@tanstack/react-store";
import type { View, ViewLayout } from "@/lib/api/types";
import type { TemplateLabelKey } from "./templates";

/**
 * The Edit View drawer's state. One drawer is mounted in the app shell; the
 * view page reads the draft to preview changes before they are saved.
 */

export interface ViewDraft {
  name: string;
  icon: string;
  description: string;
  filter: string;
  layout: ViewLayout;
  group_by: string;
  sort: string;
  visible_fields: string[];
  options: Record<string, unknown>;
}

export interface EditorState {
  open: boolean;
  mode: "edit" | "create";
  /** Create mode starts on the template picker. */
  step: "templates" | "form";
  /** The view being edited (edit mode). */
  base: View | null;
  draft: ViewDraft;
  /** Label keys a template needs; created (when missing) on save. */
  labelKeys: TemplateLabelKey[];
  /** The draft's filter as last confirmed valid by the server; previews and counts use it. */
  validFilter: string;
  /** The folder the view is filed in ("" is the top level): where a new view lands, or where an own view moves on save. */
  folderId: string;
  /** Bumped on every open so the drawer resets its local state. */
  seq: number;
  /** The draft and folder as opened (JSON); a draft that differs is dirty. */
  initial: string;
  /** The discard confirmation is showing. */
  confirmClose: boolean;
}

export const BLANK_DRAFT: ViewDraft = {
  name: "",
  icon: "layers",
  description: "",
  filter: 'status != "done" && status != "archived"',
  layout: "list",
  group_by: "",
  sort: "",
  visible_fields: [],
  options: {},
};

export function draftOf(v: View): ViewDraft {
  return {
    name: v.name,
    icon: v.icon,
    description: v.description,
    filter: v.filter,
    layout: v.layout,
    group_by: v.group_by,
    sort: v.sort,
    visible_fields: [...v.visible_fields],
    options: structuredClone(v.options ?? {}),
  };
}

function snapshot(draft: ViewDraft, folderId: string): string {
  return JSON.stringify({ draft, folderId });
}

export const viewEditor = new Store<EditorState>({
  open: false,
  mode: "edit",
  step: "form",
  base: null,
  draft: BLANK_DRAFT,
  labelKeys: [],
  validFilter: BLANK_DRAFT.filter,
  folderId: "",
  seq: 0,
  initial: snapshot(BLANK_DRAFT, ""),
  confirmClose: false,
});

/** openEditView opens the drawer on a view; `current` is what the page shows (local layout/options applied). */
export function openEditView(
  view: View,
  current?: Pick<View, "layout" | "options">,
) {
  const draft = {
    ...draftOf(view),
    ...(current
      ? {
          layout: current.layout,
          options: structuredClone(current.options ?? {}),
        }
      : {}),
  };
  const folderId = view.folder_id ?? "";
  viewEditor.setState((s) => ({
    open: true,
    mode: "edit",
    step: "form",
    base: view,
    draft,
    labelKeys: [],
    validFilter: view.filter,
    folderId,
    seq: s.seq + 1,
    initial: snapshot(draft, folderId),
    confirmClose: false,
  }));
}

/** openCreateView opens the drawer on the template picker; `folderId` files the new view in that folder. */
export function openCreateView(opts: { folderId?: string } = {}) {
  viewEditor.setState((s) => ({
    open: true,
    mode: "create",
    step: "templates",
    base: null,
    draft: { ...BLANK_DRAFT },
    labelKeys: [],
    validFilter: BLANK_DRAFT.filter,
    folderId: opts.folderId ?? "",
    seq: s.seq + 1,
    initial: snapshot(BLANK_DRAFT, opts.folderId ?? ""),
    confirmClose: false,
  }));
}

/** startFromDraft moves create mode to the form with a template's (or a duplicate's) draft. */
export function startFromDraft(
  draft: ViewDraft,
  labelKeys: TemplateLabelKey[] = [],
) {
  viewEditor.setState((s) => ({
    ...s,
    open: true,
    mode: "create",
    step: "form",
    base: null,
    draft: structuredClone(draft),
    labelKeys,
    validFilter: draft.filter,
    seq: s.seq + 1,
    initial: snapshot(draft, s.folderId),
    confirmClose: false,
  }));
}

export function backToTemplates() {
  viewEditor.setState((s) => ({ ...s, step: "templates" }));
}

/** setEditorFolder chooses the folder the view is filed in ("" is the top level). */
export function setEditorFolder(folderId: string) {
  viewEditor.setState((s) => ({ ...s, folderId }));
}

export function updateDraft(patch: Partial<ViewDraft>) {
  viewEditor.setState((s) => ({ ...s, draft: { ...s.draft, ...patch } }));
}

/** setValidFilter records that the server accepted the draft's filter. */
export function setValidFilter(filter: string) {
  viewEditor.setState((s) =>
    s.validFilter === filter ? s : { ...s, validFilter: filter },
  );
}

export function closeViewEditor() {
  viewEditor.setState((s) => ({ ...s, open: false, confirmClose: false }));
}

/** isEditorDirty reports whether the open draft differs from what was opened. */
export function isEditorDirty(s: EditorState = viewEditor.state): boolean {
  return (
    s.open && s.step === "form" && snapshot(s.draft, s.folderId) !== s.initial
  );
}

/** requestCloseViewEditor closes a clean editor and asks before dropping a dirty draft. */
export function requestCloseViewEditor() {
  if (isEditorDirty())
    viewEditor.setState((s) => ({ ...s, confirmClose: true }));
  else closeViewEditor();
}

export function cancelCloseViewEditor() {
  viewEditor.setState((s) => ({ ...s, confirmClose: false }));
}

export function useViewEditor<T>(select: (s: EditorState) => T): T {
  return useSelector(viewEditor, select);
}

export interface PreviewDraft {
  draft: ViewDraft;
  /** The last valid filter of the draft. */
  filter: string;
}

/** usePreviewDraft returns the open draft for a view, so its page can preview unsaved changes. */
export function usePreviewDraft(
  viewId: string | undefined,
): PreviewDraft | null {
  const draft = useSelector(viewEditor, (s) =>
    s.open && s.mode === "edit" && viewId && s.base?.id === viewId
      ? s.draft
      : null,
  );
  const filter = useSelector(viewEditor, (s) => s.validFilter);
  return React.useMemo(
    () => (draft ? { draft, filter } : null),
    [draft, filter],
  );
}
