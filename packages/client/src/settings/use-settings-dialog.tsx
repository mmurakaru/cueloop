import React, { useState, type Dispatch, type SetStateAction } from "react";
import {
  DEFAULT_QUICK_ACTIONS,
  loadConfig,
  persistExperimentalSync,
  persistThreadModelDefault,
  persistActions,
  persistAutoClose,
  persistDiffView,
  persistReviewWorkspace,
  persistTheme,
  type AutoClose,
  type DiffViewMode,
  type QuickAction,
  type ReviewWorkspaceMode,
} from "./config";
import {
  composeTheme,
  THEME_LABELS,
  THEME_NAMES,
  type Appearance,
  type ThemeName,
} from "../appearance/theme-presets";
import {
  AGENT_REASONING_EFFORTS,
  THREAD_HARNESSES,
  type ThreadHarness,
  type ThreadModelDefaults,
  type AgentReasoningEffort,
} from "@cueloop/schema";
import { PromptDialog } from "../ui/components/PromptDialog";
import type { Theme } from "../appearance/theme";
import type { SettingsCategory } from "./components/SettingsDialog";
import { QuickActionsEditor } from "./components/quick-actions-editor";

export interface SettingsNav {
  categoryId: string;
  rowIndex: number;
  zone: "nav" | "body";
}

export interface SettingsDialogModel {
  settingsNav: SettingsNav;
  actionsExpandedIndex: number | null;
  setActionsExpandedIndex: Dispatch<SetStateAction<number | null>>;
  settingsCategories: SettingsCategory[];
  settingsValues: Record<string, string>;
  cycleSetting: (rowKey: string) => void;
  handleSettingsKey: (name: string) => void;
  onCategorySelect: (categoryId: string) => void;
  openSettings: () => void;
}

const DOWN_KEYS = new Set(["j", "down"]);
const UP_KEYS = new Set(["k", "up"]);
const ENTER_BODY_KEYS = new Set(["l", "right", "tab", "return"]);
const BACK_TO_NAV_KEYS = new Set(["h", "left", "tab"]);
const ACTIVATE_KEYS = new Set(["return", "space", "l"]);

function moveNavZone(
  name: string,
  categoryIndex: number,
  categories: SettingsCategory[],
): SettingsNav | null {
  if (DOWN_KEYS.has(name))
    return {
      categoryId: categories[Math.min(categories.length - 1, categoryIndex + 1)]!.id,
      rowIndex: 0,
      zone: "nav",
    };

  if (UP_KEYS.has(name))
    return { categoryId: categories[Math.max(0, categoryIndex - 1)]!.id, rowIndex: 0, zone: "nav" };

  if (ENTER_BODY_KEYS.has(name))
    return { categoryId: categories[categoryIndex]!.id, rowIndex: 0, zone: "body" };

  return null;
}

function moveBodyRow(name: string, nav: SettingsNav, rowCount: number): SettingsNav | null {
  if (DOWN_KEYS.has(name)) return { ...nav, rowIndex: Math.min(rowCount - 1, nav.rowIndex + 1) };

  if (UP_KEYS.has(name)) return { ...nav, rowIndex: Math.max(0, nav.rowIndex - 1) };

  if (BACK_TO_NAV_KEYS.has(name)) return { ...nav, zone: "nav" };

  return null;
}

export function useSettingsDialog(params: {
  repoRoot?: string;
  syncEnabled: boolean;
  setSyncEnabled: Dispatch<SetStateAction<boolean>>;
  threadDefaults: Record<"pi" | "fx", ThreadModelDefaults>;
  setThreadDefaults: Dispatch<SetStateAction<Record<"pi" | "fx", ThreadModelDefaults>>>;
  theme: Theme;
  appearance: Appearance;
  autoClose: AutoClose;
  setAutoClose: Dispatch<SetStateAction<AutoClose>>;
  diffView: DiffViewMode;
  setDiffView: Dispatch<SetStateAction<DiffViewMode>>;
  themeName: ThemeName;
  setThemeName: Dispatch<SetStateAction<ThemeName>>;
  themeOverrides: Partial<Theme>;
  setTheme: Dispatch<SetStateAction<Theme>>;
  quickActions: QuickAction[];
  setQuickActions: Dispatch<SetStateAction<QuickAction[]>>;
  setMenuDialog: Dispatch<SetStateAction<"keybinds" | "settings" | null>>;
  identityName?: string;
  identityProvider: "typed" | "github";
  onSyncGithubIdentity: () => void;
  onRenameDisplayName: () => void;
  reviewSkill: string;
  reviewWorkspace: ReviewWorkspaceMode;
  setReviewWorkspace: Dispatch<SetStateAction<ReviewWorkspaceMode>>;
  threadHarness?: ThreadHarness;
  canSwitchHarness?: boolean;
  onSwitchHarness?: (harness: ThreadHarness) => void;
}): SettingsDialogModel {
  const {
    theme,
    appearance,
    autoClose,
    setAutoClose,
    diffView,
    setDiffView,
    themeName,
    setThemeName,
    themeOverrides,
    setTheme,
    quickActions,
    setQuickActions,
    setMenuDialog,
    identityName,
    identityProvider,
    onSyncGithubIdentity,
    onRenameDisplayName,
    reviewSkill,
    reviewWorkspace,
    setReviewWorkspace,
    threadHarness,
    canSwitchHarness,
    onSwitchHarness,
  } = params;

  const { threadDefaults, setThreadDefaults, syncEnabled, setSyncEnabled, repoRoot } = params;
  const [modelEditor, setModelEditor] = useState<{ harness: "pi" | "fx"; text: string } | null>(
    null,
  );

  const saveModelDefault = (): void => {
    if (!modelEditor?.text.trim()) return;

    const { harness, text } = modelEditor;
    const model = text.trim();

    persistThreadModelDefault(harness, "model", model);
    setThreadDefaults((defaults) => ({ ...defaults, [harness]: { ...defaults[harness], model } }));
    setModelEditor(null);
  };

  // open focused on the left nav, so up/down browses categories until l/tab/enter enters the body
  const [settingsNav, setSettingsNav] = useState<SettingsNav>({
    categoryId: "general",
    rowIndex: 0,
    zone: "nav",
  });
  const [actionsExpandedIndex, setActionsExpandedIndex] = useState<number | null>(null);
  const [actionsExpandedField, setActionsExpandedField] = useState<"prompt" | "metadata">("prompt");

  const commitActions = (next: QuickAction[]): void => {
    setQuickActions(next);
    persistActions(next);
  };
  const editActionPrompt = (index: number, prompt: string): void => {
    // a blank title fails the config schema and would vanish on reload, so never persist one
    if (prompt.trim().length === 0) return;

    commitActions(
      quickActions.map((action, actionIndex) =>
        actionIndex === index ? { ...action, prompt } : action,
      ),
    );
  };
  const editActionMetadata = (index: number, metadata: string): void =>
    commitActions(
      quickActions.map((action, actionIndex) =>
        actionIndex === index
          ? { ...action, metadata: metadata.trim() ? metadata : undefined }
          : action,
      ),
    );
  const resetActions = (): void => {
    setActionsExpandedIndex(null);
    commitActions(DEFAULT_QUICK_ACTIONS.map((action) => ({ ...action })));
  };
  const addAction = (): void => {
    setSettingsNav((state) => ({ ...state, zone: "body", rowIndex: quickActions.length }));
    commitActions([...quickActions, { prompt: "New action" }]);
  };

  const settingsCategories: SettingsCategory[] = [
    {
      id: "general",
      name: "General",
      rows: [
        {
          key: "autoClose",
          label: "Auto-close on submit",
          kind: "cycle",
          options: ["off", "3s", "10s"],
        },
        {
          key: "diffView",
          label: "Diff view",
          kind: "cycle",
          options: ["Split", "Stacked"],
        },
      ],
    },
    {
      id: "account",
      name: "Account",
      rows: [
        { key: "displayName", label: "Display name", kind: "text" },
        { key: "identitySource", label: "Source", kind: "text" },
        { key: "syncGithub", label: "Sync from GitHub", kind: "text" },
      ],
    },
    {
      id: "appearance",
      name: "Appearance",
      rows: [
        {
          key: "theme",
          label: "Theme",
          kind: "cycle",
          options: THEME_NAMES.map((name) => THEME_LABELS[name]),
        },
      ],
    },
    {
      id: "review",
      name: "Review",
      rows: [
        {
          key: "reviewSkill",
          label: "Skill",
          kind: "text",
        },
        {
          key: "reviewWorkspace",
          label: "Workspace",
          kind: "cycle",
          options: ["worktree", "current"],
        },
      ],
    },
    ...(canSwitchHarness
      ? [
          {
            id: "thread",
            name: "Thread",
            rows: [
              {
                key: "threadHarness",
                label: "Harness",
                kind: "cycle" as const,
                options: [...THREAD_HARNESSES],
              },
              { key: "piModel", label: "pi default model", kind: "text" as const },
              {
                key: "piEffort",
                label: "pi default effort",
                kind: "cycle" as const,
                options: [...AGENT_REASONING_EFFORTS],
              },
              { key: "fxModel", label: "fx default model", kind: "text" as const },
              {
                key: "fxEffort",
                label: "fx default effort",
                kind: "cycle" as const,
                options: [...AGENT_REASONING_EFFORTS],
              },
            ],
            customBody: modelEditor ? (
              <PromptDialog
                isOpen
                title=" Default model for new Threads "
                label={`${modelEditor.harness} model (provider/model)`}
                value={modelEditor.text}
                onInput={(text) => setModelEditor({ ...modelEditor, text })}
                onSave={saveModelDefault}
                onCancel={() => setModelEditor(null)}
                theme={theme}
              />
            ) : undefined,
          },
        ]
      : []),
    {
      id: "actions",
      name: "Actions",
      rows: [],
      customBody: (
        <QuickActionsEditor
          actions={quickActions}
          selectedIndex={settingsNav.categoryId === "actions" ? settingsNav.rowIndex : -1}
          expandedIndex={actionsExpandedIndex}
          expandedField={actionsExpandedField}
          onToggleExpand={(index, field) => {
            setSettingsNav((state) => ({ ...state, zone: "body", rowIndex: index }));
            setActionsExpandedField(field);
            setActionsExpandedIndex((current) => (current === index ? null : index));
          }}
          onEditPrompt={editActionPrompt}
          onEditMetadata={editActionMetadata}
          onReset={resetActions}
          onAdd={addAction}
          theme={theme}
        />
      ),
    },
    {
      id: "experimental",
      name: "Experimental",
      rows: [
        {
          key: "multiplayerSync",
          label: "Multiplayer sync",
          kind: "cycle",
          options: ["Off", "On"],
        },
      ],
    },
    {
      id: "keybinds",
      name: "Keybinds",
      rows: [],
    },
  ];
  const settingsValues = {
    multiplayerSync: syncEnabled ? "On" : "Off",
    autoClose: autoClose === "off" ? "off" : `${autoClose}s`,
    diffView: diffView === "split" ? "Split" : "Stacked",
    theme: THEME_LABELS[themeName],
    displayName: identityName ?? "-- not set --",
    identitySource: identityProvider === "github" ? "GitHub" : "typed",
    syncGithub: "enter to sync",
    reviewSkill,
    reviewWorkspace,
    threadHarness: threadHarness ?? "kundi",
    piModel: threadDefaults.pi.model.replace(/^[^/]+\//, ""),
    piEffort: threadDefaults.pi.effort,
    fxModel: threadDefaults.fx.model.replace(/^[^/]+\//, ""),
    fxEffort: threadDefaults.fx.effort,
  };
  const cycleSetting = (rowKey: string): void => {
    if (rowKey === "piModel" || rowKey === "fxModel") {
      const harness = rowKey === "piModel" ? "pi" : "fx";

      setModelEditor({ harness, text: threadDefaults[harness].model });
    } else if (rowKey === "piEffort" || rowKey === "fxEffort") {
      const harness = rowKey === "piEffort" ? "pi" : "fx";
      const efforts = AGENT_REASONING_EFFORTS;
      const effort: AgentReasoningEffort =
        efforts[(efforts.indexOf(threadDefaults[harness].effort) + 1) % efforts.length]!;

      persistThreadModelDefault(harness, "effort", effort);
      setThreadDefaults((defaults) => ({
        ...defaults,
        [harness]: { ...defaults[harness], effort },
      }));
    } else if (rowKey === "threadHarness") {
      const index = THREAD_HARNESSES.indexOf(threadHarness ?? "kundi");

      onSwitchHarness?.(THREAD_HARNESSES[(index + 1) % THREAD_HARNESSES.length]!);
    } else if (rowKey === "autoClose") {
      const next: AutoClose = autoClose === "off" ? 3 : autoClose === 3 ? 10 : "off";

      setAutoClose(next);
      persistAutoClose(next);
    } else if (rowKey === "diffView") {
      const next: DiffViewMode = diffView === "stacked" ? "split" : "stacked";

      setDiffView(next);
      persistDiffView(next);
    } else if (rowKey === "theme") {
      const next = THEME_NAMES[(THEME_NAMES.indexOf(themeName) + 1) % THEME_NAMES.length]!;

      setThemeName(next);
      setTheme(composeTheme(next, themeOverrides, appearance));
      persistTheme(next);
    } else if (rowKey === "syncGithub") {
      onSyncGithubIdentity();
    } else if (rowKey === "displayName") {
      onRenameDisplayName();
    } else if (rowKey === "reviewWorkspace") {
      const next: ReviewWorkspaceMode = reviewWorkspace === "worktree" ? "current" : "worktree";

      setReviewWorkspace(next);
      persistReviewWorkspace(next);
    }
  };

  const activateSetting = (rowKey: string): void => {
    if (rowKey === "multiplayerSync") {
      persistExperimentalSync(!syncEnabled, undefined, repoRoot);
      setSyncEnabled(loadConfig({ repoRoot }).experimental.sync);

      return;
    }

    cycleSetting(rowKey);
  };

  const openSettings = (): void => {
    setSettingsNav({ categoryId: "general", rowIndex: 0, zone: "nav" });
    setActionsExpandedIndex(null);
    setMenuDialog("settings");
  };

  const onCategorySelect = (categoryId: string): void => {
    // ignore a select that names no real category, so the key handler never dereferences nothing
    if (!settingsCategories.some((category) => category.id === categoryId)) return;

    setActionsExpandedIndex(null);
    setSettingsNav({ categoryId, rowIndex: 0, zone: "body" });
  };

  const handleSettingsKey = (name: string): void => {
    if (modelEditor) {
      if (name === "escape") setModelEditor(null);
      else if (name === "return") saveModelDefault();

      return;
    }

    // an open system-prompt input owns typing; only esc (close it) escapes here
    if (actionsExpandedIndex !== null) {
      if (name === "escape") setActionsExpandedIndex(null);

      return;
    }

    if (name === "escape") return void setMenuDialog(null);

    const categoryIndex = settingsCategories.findIndex(
      (category) => category.id === settingsNav.categoryId,
    );
    const category = settingsCategories[categoryIndex]!;

    if (settingsNav.zone === "nav") {
      const next = moveNavZone(name, categoryIndex, settingsCategories);

      if (next) setSettingsNav(next);

      return;
    }

    // the Actions category is a list of quick actions plus a trailing "add" row
    if (category.id === "actions") {
      const moved = moveBodyRow(name, settingsNav, quickActions.length + 1);

      if (moved) return void setSettingsNav(moved);

      if (ACTIVATE_KEYS.has(name)) {
        if (settingsNav.rowIndex === quickActions.length) addAction();
        else {
          setActionsExpandedField("prompt");
          setActionsExpandedIndex(settingsNav.rowIndex);
        }
      }

      return;
    }

    const moved = moveBodyRow(name, settingsNav, category.rows.length);

    if (moved) return void setSettingsNav(moved);

    if (name === "return" || name === "space")
      activateSetting(category.rows[settingsNav.rowIndex]!.key);
  };

  return {
    settingsNav,
    actionsExpandedIndex,
    setActionsExpandedIndex,
    settingsCategories,
    settingsValues,
    cycleSetting: activateSetting,
    handleSettingsKey,
    onCategorySelect,
    openSettings,
  };
}
