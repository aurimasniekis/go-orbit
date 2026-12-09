import { Store, useSelector } from '@tanstack/react-store'

/**
 * The label key editor is one sheet for the whole app: Settings → Labels &
 * fields opens it, and so do "Edit field…" in the inspector and on group
 * headers, without leaving the screen. `key` null is "new field".
 */
export interface LabelEditorState {
  open: boolean
  key: string | null
}

export const labelEditor = new Store<LabelEditorState>({ open: false, key: null })

export function openLabelKeyEditor(key: string | null) {
  labelEditor.setState(() => ({ open: true, key }))
}

export function closeLabelKeyEditor() {
  labelEditor.setState((s) => ({ ...s, open: false }))
}

export function useLabelEditor(): LabelEditorState {
  return useSelector(labelEditor, (s) => s)
}
