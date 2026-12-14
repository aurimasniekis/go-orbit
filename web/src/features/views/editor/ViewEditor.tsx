import * as React from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useBlocker,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  ListFilter,
  LoaderCircle,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useInspectorMode } from "@/features/items/inspector/Inspector";
import { etagFor } from "@/features/items/api";
import {
  flattenPages,
  itemListQuery,
  useLabelKeys,
} from "@/features/items/queries";
import { announce } from "@/lib/announce";
import { ApiError, errorMessage } from "@/lib/api/client";
import { qk, viewsQuery } from "@/lib/api/queries";
import type { LabelKey, View } from "@/lib/api/types";
import { useSession } from "@/lib/session";
import { useShortcut } from "@/lib/shortcuts";
import { fromExpr, toExpr, type FilterModel } from "../filter/builder";
import { mergeOptions, readOptions } from "../options";
import {
  deleteView,
  getView,
  putView,
  createView,
  validateFilter,
} from "../view-api";
import { useViewWriter } from "../view-mutations";
import { prefKey, setViewPref, useResetViewPreferences } from "../view-prefs";
import {
  backToTemplates,
  cancelCloseViewEditor,
  closeViewEditor,
  isEditorDirty,
  requestCloseViewEditor,
  setValidFilter,
  startFromDraft,
  updateDraft,
  useViewEditor,
  viewEditor,
  type EditorState,
} from "./editor-store";
import { ExpressionEditor, type ExprError } from "./ExpressionEditor";
import { FilterBuilder } from "./FilterBuilder";
import { LayoutPicker } from "./LayoutPicker";
import { FolderSection } from "./FolderSection";
import { draftInput, ensureLabelKeys, filterErrorOf } from "./save";
import {
  FieldsEditor,
  GroupBySelect,
  IconPicker,
  LayoutOptions,
  QuickFiltersEditor,
  Row,
  Section,
  SortEditor,
} from "./sections";
import { TemplatePicker } from "./TemplatePicker";
import type { TemplateLabelKey } from "./templates";

/**
 * The Edit View drawer. Desktop: a 400 px panel on the right (pushing the
 * page on wide screens, over it below); phones: a bottom sheet. It edits a
 * draft; the page behind previews the draft live (layout, grouping, fields,
 * and the filter once the server accepts it). Save replaces the view with
 * If-Match; Discard drops the draft.
 */
export default function ViewEditor() {
  const open = useViewEditor((s) => s.open);
  const seq = useViewEditor((s) => s.seq);
  const step = useViewEditor((s) => s.step);
  const modeOf = useViewEditor((s) => s.mode);
  const mode = useInspectorMode();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const confirmClose = useViewEditor((s) => s.confirmClose);
  // Navigating anywhere closes the editor; a dirty draft asks first.
  const confirmed = React.useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      isEditorDirty() && current.pathname !== next.pathname,
    enableBeforeUnload: () => isEditorDirty(),
    withResolver: true,
  });
  const askDiscard = confirmClose || blocker.status === "blocked";
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (viewEditor.state.open) closeViewEditor();
  }, [pathname]);
  if (!open) return null;

  const discardDialog = (
    <ConfirmDialog
      open={askDiscard}
      onOpenChange={(o) => {
        if (o) return;
        const kept = !confirmed.current;
        confirmed.current = false;
        cancelCloseViewEditor();
        if (kept && blocker.status === "blocked") blocker.reset();
      }}
      title="Discard unsaved changes?"
      description="Your edits to this view have not been saved."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      tone="danger"
      onConfirm={() => {
        confirmed.current = true;
        const b = blocker.status === "blocked" ? blocker : null;
        closeViewEditor();
        b?.proceed();
      }}
    />
  );

  const title =
    step === "templates" || modeOf === "create" ? "New view" : "Edit view";
  // In a dialog the sheet's own (visually hidden) title names it; the visible title is not a second heading.
  const body = <EditorBody key={seq} heading={mode === "push"} />;

  if (mode === "push") {
    return (
      <>
        <PushPanel title={title}>{body}</PushPanel>
        {discardDialog}
      </>
    );
  }
  return (
    <>
      <Sheet open onOpenChange={(o) => !o && requestCloseViewEditor()}>
        <SheetContent
          title={title}
          bare
          width={400}
          aria-label={title}
          className={
            mode === "sheet"
              ? "h-[calc(min(100dvh,var(--visual-height,100dvh))-env(safe-area-inset-top)-8px)] max-h-none"
              : undefined
          }
          bodyClassName="flex flex-col overflow-hidden p-0 px-0 pb-0"
        >
          {body}
        </SheetContent>
      </Sheet>
      {discardDialog}
    </>
  );
}

function PushPanel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLElement>(null);
  useShortcut("escape", requestCloseViewEditor, {
    description: "Close the view editor",
    scope: "List",
    when: (e) => {
      const t = e.target as HTMLElement | null;
      return !t?.closest?.(
        '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"], [aria-expanded="true"], .cm-tooltip-autocomplete',
      );
    },
  });
  React.useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      data-view-editor=""
      className="fixed inset-y-0 right-0 z-30 flex w-[400px] flex-col border-l border-subtle bg-surface outline-none motion-safe:animate-sheet-right-in"
    >
      {children}
    </aside>
  );
}

/** asLabelKey shows a template's not-yet-created key in pickers and autocomplete. */
function asLabelKey(k: TemplateLabelKey, i: number): LabelKey {
  return {
    id: "",
    key: k.key,
    name: k.name,
    type: k.type,
    icon: k.icon,
    values: k.values ?? [],
    position: 10_000 + i,
    item_count: 0,
    revision: 0,
    created_at: "",
    updated_at: "",
  };
}

type Check =
  { state: "idle" | "checking" | "ok" } | { state: "error"; error: ExprError };

function EditorBody({ heading }: { heading: boolean }) {
  const st = useViewEditor((s) => s) as EditorState;
  const { draft, base, mode, step } = st;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const writer = useViewWriter();
  const keys = useLabelKeys();
  const views = useQuery(viewsQuery).data ?? [];
  const { data: session } = useSession();
  const me = session?.user?.id;

  const labelKeys = React.useMemo(() => {
    if (!st.labelKeys.length) return keys.byKey;
    const m = new Map(keys.byKey);
    st.labelKeys.forEach(
      (k, i) => !m.has(k.key) && m.set(k.key, asLabelKey(k, i)),
    );
    return m;
  }, [keys.byKey, st.labelKeys]);
  const keyList = React.useMemo(() => [...labelKeys.values()], [labelKeys]);

  // Filter: the builder when it can show the expression, else the text.
  const initial = React.useMemo(() => fromExpr(draft.filter), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = React.useState<"builder" | "expression">(
    initial.ok ? "builder" : "expression",
  );
  const [model, setModel] = React.useState<FilterModel>(
    initial.ok ? initial.model : { match: "all", conditions: [] },
  );
  const representable = React.useMemo(
    () => fromExpr(draft.filter),
    [draft.filter],
  );
  const [check, setCheck] = React.useState<Check>({ state: "idle" });

  React.useEffect(() => {
    const f = draft.filter;
    const ac = new AbortController();
    setCheck({ state: "checking" });
    const t = setTimeout(() => {
      validateFilter(f, ac.signal).then(
        (r) => {
          if (ac.signal.aborted) return;
          if (r.ok) {
            setCheck({ state: "ok" });
            setValidFilter(f);
          } else
            setCheck({
              state: "error",
              error: {
                message: r.message ?? "This filter is not valid.",
                position: r.position,
              },
            });
        },
        (e: unknown) => {
          if (ac.signal.aborted) return;
          setCheck(
            e instanceof ApiError
              ? { state: "error", error: { message: errorMessage(e) } }
              : { state: "idle" },
          );
        },
      );
    }, 300);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [draft.filter]);

  // Live count: the same list the page previews (shared cache entry).
  const countParams =
    base && st.validFilter === base.filter
      ? null
      : { filter: st.validFilter, sort: draft.sort || undefined };
  const cq = useInfiniteQuery({
    ...itemListQuery(countParams ?? {}),
    enabled: !!countParams && step === "form",
    placeholderData: keepPreviousData,
  });
  const count = countParams
    ? cq.data
      ? `${flattenPages(cq.data.pages).length}${cq.hasNextPage ? "+" : ""}`
      : null
    : String(base?.item_count ?? "");

  const own = !!base && !base.system && !!me && base.owner_id === me;
  const canSave = mode === "create" || (base ? base.system || own : false);
  const [saving, setSaving] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const nameError = draft.name.trim() ? undefined : "Give the view a name.";
  const [touched, setTouched] = React.useState(false);

  const finish = (v: View, created: boolean) => {
    if (created)
      qc.setQueryData<View[] | null>(qk.views, (l) =>
        l && !l.some((x) => x.id === v.id) ? [...l, v] : l,
      );
    writer.store(v);
    void qc.invalidateQueries({ queryKey: qk.views });
    // The drawer saved the view: this device's quick changes are part of it now.
    setViewPref(prefKey(me, v.id), () => undefined);
    if (v.system) setViewPref(prefKey(me, v.slug), () => undefined);
    closeViewEditor();
    announce(created ? `Created ${v.name}` : `Saved ${v.name}`, "success");
    if (created)
      void navigate({ to: "/views/$slug", params: { slug: v.slug } });
  };

  const save = async (overwrite = false) => {
    setTouched(true);
    setFormError(null);
    if (nameError) return;
    if (check.state === "error") {
      setTab("expression");
      return;
    }
    setSaving(true);
    try {
      if (st.labelKeys.length) {
        const created = await ensureLabelKeys(st.labelKeys, keys.byKey);
        if (created.length)
          void qc.invalidateQueries({ queryKey: qk.labelKeys });
      }
      const input = draftInput(draft, base, views);
      // A new view lands in the chosen folder; an own view moves only when the choice changed.
      if (
        mode === "create"
          ? st.folderId
          : own && st.folderId !== (base?.folder_id ?? "")
      )
        input.folder_id = st.folderId;
      if (base) {
        const latest = viewEditor.state.base ?? base;
        const v = await putView(
          base.id,
          input,
          overwrite ? "*" : etagFor(latest.revision),
        );
        finish(v, false);
      } else {
        finish(await createView(input), true);
      }
    } catch (e) {
      const fe = filterErrorOf(e);
      if (fe) {
        setCheck({ state: "error", error: fe });
        setTab("expression");
      } else if (e instanceof ApiError && e.status === 412) setConflict(true);
      else if (e instanceof ApiError && e.status === 409)
        setFormError(
          base
            ? "Only the owner can change this view. Duplicate it to make your own."
            : errorMessage(e),
        );
      else setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const reloadLatest = async () => {
    if (!base) return;
    try {
      const latest = await getView(base.id);
      writer.store(latest);
      // Keep the draft; base it on the latest revision.
      viewEditor.setState((s) => ({ ...s, base: latest }));
      setConflict(false);
      announce(
        "Loaded the latest version. Your changes are kept; save again to apply them.",
        "info",
      );
    } catch (e) {
      setFormError(errorMessage(e));
    }
  };

  const resetPrefs = useResetViewPreferences();
  const [resetting, setResetting] = React.useState(false);
  const resetToDefault = async () => {
    if (!base) return;
    setResetting(true);
    const v = await resetPrefs(base);
    setResetting(false);
    if (!v) return;
    setViewPref(prefKey(me, v.id), () => undefined);
    closeViewEditor();
  };

  const duplicate = () =>
    startFromDraft(
      {
        ...draft,
        name: `${draft.name || base?.name || "View"} copy`,
        options: structuredClone(draft.options),
      },
      st.labelKeys,
    );

  const remove = async () => {
    if (!base) return;
    try {
      await deleteView(base.id, base.revision);
      qc.setQueryData<View[] | null>(qk.views, (l) =>
        l ? l.filter((v) => v.id !== base.id) : l,
      );
      void qc.invalidateQueries({ queryKey: qk.views });
      setViewPref(prefKey(me, base.id), () => undefined);
      closeViewEditor();
      announce(`Deleted ${base.name}`, "success");
      if (pathname === `/views/${base.slug}`) void navigate({ to: "/today" });
    } catch (e) {
      announce(
        e instanceof ApiError && e.status === 409
          ? "Only the owner can delete this view."
          : errorMessage(e),
        "error",
      );
      throw e;
    }
  };

  const header = (
    <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-4 py-3 max-md:pt-1">
      {step === "form" && mode === "create" && (
        <IconButton
          label="Back to templates"
          icon={<ArrowLeft />}
          size="icon-sm"
          tooltip={false}
          onClick={backToTemplates}
          className="pointer-coarse:size-11"
        />
      )}
      {React.createElement(
        heading ? "h2" : "p",
        {
          className:
            "min-w-0 flex-1 truncate text-[15px] leading-6 font-semibold tracking-[-0.01em] text-primary",
          "aria-hidden": heading ? undefined : true,
        },
        step === "templates" || mode === "create" ? "New view" : "Edit view",
      )}
      {step === "form" && count !== null && (
        <span
          className="inline-flex h-6 items-center gap-1.5 rounded-full bg-elevated px-2.5 text-meta text-secondary"
          aria-live="polite"
        >
          {cq.isFetching && countParams ? (
            <LoaderCircle
              className="size-3 animate-spin motion-reduce:animate-none"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : null}
          <span className="font-mono tabular">{count}</span>{" "}
          {count === "1" ? "item" : "items"}
        </span>
      )}
      <IconButton
        label="Close"
        icon={<X />}
        size="icon-sm"
        tooltip={false}
        onClick={requestCloseViewEditor}
        className="pointer-coarse:size-11"
      />
    </div>
  );

  if (step === "templates") {
    return (
      <>
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
          <TemplatePicker labelKeys={keys.byKey} />
        </div>
      </>
    );
  }

  const opts = readOptions(draft.options, draft);
  const exprError = check.state === "error" ? check.error : null;
  const errId = "view-filter-error";

  return (
    <>
      {header}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-6"
        data-view-editor-body=""
      >
        {base?.system && (
          <p className="mb-3 rounded-md bg-time-soft px-3 py-2 text-[13px] leading-5 text-time-fg">
            A built-in view. Layout, grouping, sort, fields and options are
            saved for you only; its name, icon, description and filter change
            for everyone in the household.
          </p>
        )}
        {base && !base.system && !own && (
          <p className="mb-3 rounded-md bg-elevated px-3 py-2 text-[13px] leading-5 text-secondary">
            Shared with you. Only its owner can save changes; duplicate it to
            make your own.
          </p>
        )}

        <div className="flex items-start gap-2.5">
          <IconPicker
            value={draft.icon}
            onChange={(icon) => updateDraft({ icon })}
          />
          <div className="min-w-0 flex-1">
            <Input
              aria-label="View name"
              value={draft.name}
              onChange={(e) => updateDraft({ name: e.target.value })}
              onBlur={() => setTouched(true)}
              placeholder="Name"
              inputSize="lg"
              maxLength={80}
              aria-invalid={touched && !!nameError}
              className="text-[15px] font-medium"
              autoFocus={mode === "create"}
            />
            {touched && nameError && (
              <p className="mt-1 text-meta text-urgent-fg">{nameError}</p>
            )}
          </div>
        </div>
        <Textarea
          aria-label="Description"
          value={draft.description}
          onChange={(e) => updateDraft({ description: e.target.value })}
          placeholder="Description (optional)"
          minRows={1}
          maxRows={4}
          className="mt-2.5 text-[13px]"
        />

        <FolderSection />

        <Section title="Filter" className="mt-5">
          <Tabs
            value={tab}
            onValueChange={(v) => {
              if (v === "builder") {
                const r = fromExpr(draft.filter);
                if (!r.ok) return;
                setModel(r.model);
              }
              setTab(v as "builder" | "expression");
            }}
          >
            <TabsList>
              <TabsTrigger
                value="builder"
                disabled={!representable.ok && tab !== "builder"}
              >
                <ListFilter strokeWidth={1.75} aria-hidden="true" /> Builder
              </TabsTrigger>
              <TabsTrigger value="expression">
                <Code2 strokeWidth={1.75} aria-hidden="true" /> Expression
              </TabsTrigger>
            </TabsList>
            <TabsContent value="builder">
              <FilterBuilder
                model={model}
                labelKeys={labelKeys}
                onChange={(m) => {
                  setModel(m);
                  updateDraft({ filter: toExpr(m) });
                }}
              />
            </TabsContent>
            <TabsContent value="expression">
              <ExpressionEditor
                value={draft.filter}
                onChange={(filter) => updateDraft({ filter })}
                error={exprError}
                labelKeys={keyList}
                aria-describedby={errId}
                aria-invalid={!!exprError}
              />
              {!representable.ok && check.state !== "error" && (
                <p className="mt-1.5 text-meta text-muted">
                  The builder cannot show this filter ({representable.reason}),
                  so it is edited as text.
                </p>
              )}
            </TabsContent>
          </Tabs>
          <FilterStatus id={errId} check={check} filter={draft.filter} />
        </Section>

        <Section title="Layout" className="mt-5">
          <LayoutPicker
            value={draft.layout}
            onChange={(layout) => updateDraft({ layout })}
          />
          {draft.layout !== "timeline" && draft.layout !== "aisle" && (
            <Row label="Group by" htmlFor="view-group-by">
              <GroupBySelect
                id="view-group-by"
                value={draft.group_by}
                onChange={(group_by) => updateDraft({ group_by })}
                labelKeys={labelKeys}
                layout={draft.layout}
              />
            </Row>
          )}
          <div className="mt-1">
            <LayoutOptions
              layout={draft.layout}
              raw={draft.options}
              groupBy={draft.group_by}
              labelKeys={labelKeys}
              onChange={(p) =>
                updateDraft({
                  options: mergeOptions(viewEditor.state.draft.options, p),
                })
              }
            />
          </div>
        </Section>

        <Section title="Sort" className="mt-5">
          <SortEditor
            sort={draft.sort}
            more={opts.sort_more}
            labelKeys={labelKeys}
            onChange={(sort, more) =>
              updateDraft({
                sort,
                options: mergeOptions(viewEditor.state.draft.options, {
                  sort_more: more,
                }),
              })
            }
          />
          {draft.layout === "board" && draft.sort !== "sort_key:asc" && (
            <p className="mt-2 text-meta text-muted">
              Sort by manual order to reorder cards within a column.
            </p>
          )}
        </Section>

        <Section title="Fields" className="mt-5">
          <FieldsEditor
            value={draft.visible_fields}
            onChange={(visible_fields) => updateDraft({ visible_fields })}
            labelKeys={labelKeys}
          />
        </Section>

        <Section title="Quick filters" className="mt-5">
          <QuickFiltersEditor
            value={opts.quick_filters}
            labelKeys={labelKeys}
            onChange={(quick_filters) =>
              updateDraft({
                options: mergeOptions(viewEditor.state.draft.options, {
                  quick_filters,
                }),
              })
            }
          />
        </Section>

        {base && (
          <Section title="More" className="mt-5">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={duplicate}>
                <Copy aria-hidden="true" strokeWidth={1.75} /> Duplicate
              </Button>
              {base.system && base.personalized && (
                <Button
                  variant="secondary"
                  onClick={() => void resetToDefault()}
                  disabled={resetting}
                >
                  <RotateCcw aria-hidden="true" strokeWidth={1.75} /> Reset to
                  default
                </Button>
              )}
              {own && (
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 aria-hidden="true" strokeWidth={1.75} /> Delete view
                </Button>
              )}
            </div>
          </Section>
        )}
      </div>

      <div className="shrink-0 border-t border-subtle px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {conflict && (
          <div
            role="alert"
            className="mb-3 rounded-md border border-time/30 bg-time-soft px-3 py-2.5 text-[13px] leading-5 text-time-fg"
          >
            <p className="flex items-start gap-2">
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              Someone changed this view since you opened it.
            </p>
            <div className="mt-2 flex flex-wrap gap-2 pl-6">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void reloadLatest()}
              >
                Keep my changes, rebase
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void save(true)}>
                Overwrite theirs
              </Button>
            </div>
          </div>
        )}
        {formError && (
          <p role="alert" className="mb-2 text-meta text-urgent-fg">
            {formError}
          </p>
        )}
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            onClick={requestCloseViewEditor}
            className="pointer-coarse:h-11"
          >
            Discard
          </Button>
          <div className="flex-1" />
          <Button
            variant="primary"
            onClick={() => void save()}
            disabled={saving || !canSave}
            className="min-w-24 pointer-coarse:h-11"
          >
            {saving ? (
              <LoaderCircle
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Check aria-hidden="true" strokeWidth={2} />
            )}
            {mode === "create" ? "Create view" : "Save"}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${base?.name ?? "view"}?`}
        description="The view goes away for you and everyone it is shared with. Items stay as they are."
        confirmLabel="Delete view"
        tone="danger"
        onConfirm={remove}
      />
    </>
  );
}

function FilterStatus({
  id,
  check,
  filter,
}: {
  id: string;
  check: Check;
  filter: string;
}) {
  if (check.state === "error") {
    const pos = check.error.position;
    return (
      <p
        id={id}
        role="alert"
        className="mt-2 flex items-start gap-1.5 text-meta leading-5 text-urgent-fg"
        data-filter-error=""
      >
        <AlertTriangle
          className="mt-0.5 size-3.5 shrink-0"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span>
          {check.error.message}
          {pos !== undefined && pos >= 0 && (
            <span className="ml-1 font-mono text-micro opacity-80">
              at {Math.min(pos, filter.length) + 1}
            </span>
          )}
        </span>
      </p>
    );
  }
  return (
    <p
      id={id}
      className="mt-2 flex h-5 items-center gap-1.5 text-meta text-muted"
      aria-live="polite"
    >
      {check.state === "checking" && "Checking…"}
      {check.state === "ok" && (
        <>
          <Check
            className="size-3.5 text-location-fg"
            strokeWidth={2}
            aria-hidden="true"
          />{" "}
          {filter.trim() ? "Valid filter" : "No filter: every item"}
        </>
      )}
    </p>
  );
}
