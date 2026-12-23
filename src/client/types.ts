import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types';
import type { SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client';
import type { ModelDirectory, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type { CompatSuggestion, InputModalities, InputSource, ReasoningEfforts, ThinkingLevel } from '../knowledge.js';
export type SettingsRemoteResult<T> = {
  ok: true;
  value: T;
} | {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};
export interface SettingsRemoteApi {
  describe(): Promise<SettingsRemoteResult<SettingsDescribeValue>>;
  mutate(ns: string, ops: SettingsPathOpView[], expectedRevision?: number): Promise<SettingsRemoteResult<SettingsNamespaceView>>;
}
export interface ConfigFormsLike {
  get(entryId: string): SettingsScopeReadLike;
}
/**
 * `ctx.get('settingsScope')`, as 0.1.5 through 0.1.6 register it: a `SettingsScopeBinder`, NOT a
 * scope. The binder only mints scopes via {@link bind}; `getSnapshot()` lives on the scope `bind`
 * returns. Treating the binder as a scope makes every read throw, so the plugin must bind its own
 * namespace first.
 */
export interface SettingsScopeBinderLike {
  bind(spec: {
    namespace: string;
  }): SettingsScopeReadLike;
}
/**
 * Deliberately read-only: the scope's `mutate` settles `void`, which makes a refused write
 * indistinguishable from a committed one. The plugin's queues must keep a failed intent for the
 * next pass, so writes still go through `settings.mutate`, where the refusal code is observable.
 */
export interface SettingsScopeReadLike {
  getSnapshot(): {
    status: 'loading' | 'ready' | 'unavailable';
    value?: unknown;
    base?: unknown;
    user?: unknown;
    revision?: number;
    writable?: boolean;
  };
}
export interface RemoteApi {
  settings: SettingsRemoteApi;
  /**
   * The official settings read face, when the shell provides one. Optional: versions before 0.1.5
   * and deployments without `ui-settings` keep the wire-describe path, and the plugin never
   * declares either optional service in its `inject` (a hard dependency would refuse to activate
   * the browser half on a kernel that predates it).
   */
  scope?: SettingsScopeReadLike;
}
export type { SettingsNamespaceView, SettingsPathOpView };
export interface SettingsJoin {
  namespace: SettingsNamespaceView | undefined;
  writable: boolean;
  /**
   * Where the join came from, when the reader produced it. A mirrored read is free but can lag a
   * write the mirror has not folded in yet; a wire read is authoritative. A caller about to fence
   * a write on this revision must know which one it is holding -- and it must not go to the wire
   * just to find out, because the host's `describe()` emits `settings/document-updated`.
   * `'scope-stale'` is a mirrored read taken while the mirror was reloading: the last snapshot it
   * had accepted. It is good enough to RENDER from and must never fence a write (its revision may
   * already be superseded). Undefined for a join a mock built by hand, which is never stale.
   */
  source?: 'scope' | 'wire' | 'scope-stale';
}
/**
 * The client shell's context face, declared locally instead of imported: the assembly packages
 * merge their services into cordis' `Context`, but a third-party client contribution pins only the
 * members it calls. The `remote.settings` face is the official one; `get` / `inject` / `slots`
 * stay optional structural reads (see client/index.ts).
 */
export interface ClientContext {
  locale: {
    register(ns: string, dict: Record<string, unknown>): unknown;
    bind(ns: string): unknown;
    subscribe?(fn: () => void): () => void;
    getSnapshot?(): {
      revision?: number;
    };
  };
  remote: {
    $on(event: 'settings/document-updated', listener: (ns: unknown, revision?: number) => void): () => void;
    settings: SettingsRemoteApi;
  };
  on(event: 'connection/reset', listener: () => void): () => void;
  effect(fn: () => unknown, name?: string): unknown;
  get?(name: string): unknown;
  inject?(names: string[], callback: () => unknown): unknown;
}
export interface SlotRegistrarFace {
  inject(name: string, registrar: () => unknown): unknown;
  register(options: {
    name: string;
    key?: string;
    id?: string;
    order?: number;
    inject?: () => Record<string, unknown>;
    [extra: string]: unknown;
  }, component: unknown): () => void;
}
export type DirectoryGroupLike = ModelDirectoryState['groups'][number];
export type EffortLevelLike = NonNullable<DirectoryGroupLike['models'][number]['reasoning']>['efforts'][number];
export type DirectoryCurrentLike = ModelSelection;
export type ModelDirectoryStateLike = ModelDirectoryState;
export type ModelDirectoryLike = ModelDirectory;
export type WriteEffortsReply = {
  ok: true;
  staged?: boolean;
} | {
  ok: false;
  error: string;
};
export type SuggestReply =
  | {
      ok: true
      suggestion: {
        efforts: ReasoningEfforts | false
        compat?: CompatSuggestion
        defaultEffort?: ThinkingLevel
        input?: InputModalities
        inputSource?: InputSource
        imageGen?: boolean
        /** Reference context window; a mounted row also echoes it into the official capacity input. */
        contextWindow?: number
        /** Reference max output tokens; a mounted row also echoes it into the official capacity input. */
        maxTokens?: number
        matched: boolean
        source: string
        confidence: 'high' | 'medium' | 'low'
        endpoint?: { reasoning: boolean | 'unknown'; source: string | null }
      }
    }
  | { ok: false; error: string }

export interface StagedRouteFacts {
  api?: string;
  baseURL?: string;
}
/**
 * The modality part of a write intent. Undefined leaves whatever the document holds untouched (a
 * staged flush must not strip declarations it never carried); null unsets the declaration durably
 * (the marker records the absence as a decision); an array writes exactly those modalities.
 */
export type InputIntent = InputModalities | null | undefined;
/**
 * The image-generation part of a write intent. Undefined leaves whatever the document holds
 * untouched (a ladder-only edit never flips the row's kind); false clears the marker durably; true
 * writes it — the composer's switcher then hides the row (it cannot serve a chat turn).
 */
export type ImageGenIntent = boolean | null | undefined;
/**
 * The effort-ladder part of a write intent. Undefined unsets the declaration durably (the marker
 * records the absence); the 'keep' sentinel leaves whatever the document holds completely
 * untouched -- what a modality-only edit must send, so applying an image toggle never marks a
 * never-declared ladder as deliberately unset.
 */
export type EffortWriteIntent = ReasoningEfforts | false | undefined | 'keep';
/**
 * The per-model default-effort part of a write intent. Undefined leaves the stored pick untouched
 * (a ladder-only edit never clears it); null clears it durably (back to the memory chain); a
 * string writes exactly that level -- one of the model's own declared ladder keys.
 */
export type DefaultEffortIntent = string | null | undefined;
export interface HeldWrite {
  efforts: EffortWriteIntent;
  compat?: CompatSuggestion;
  input?: InputIntent;
  imageGen?: ImageGenIntent;
  defaultEffort?: DefaultEffortIntent;
}
/**
 * Since C2 the editor owns no commit action of its own: a change is reported the moment it
 * happens, and the injector decides where the intent lands — the staged ledger while the route is
 * unsaved, the held-write ledger while the official card is open. The official card's own Save is
 * what commits them (issue #7), so the editor never branches on `staged` for its write path.
 */
export interface PendingWrite {
  efforts: EffortWriteIntent;
  compat?: CompatSuggestion;
  input?: InputIntent;
  imageGen?: ImageGenIntent;
  defaultEffort?: DefaultEffortIntent;
}
/**
 * The parts {@link pendingWriteOf} assembles into one {@link PendingWrite}: the already-resolved
 * ladder and modality intents plus the compat block the write carries. Shared by the two writers
 * of a suggestion — the row's own editor and the injector's provider-wide adapt — so one
 * suggestion can never produce two different documents.
 */
export interface PendingWriteParts {
  efforts: EffortWriteIntent;
  input?: InputIntent;
  imageGen?: ImageGenIntent;
  appliedCompat?: CompatSuggestion;
  routeApi?: string;
  initialCompat?: CompatSuggestion;
  defaultEffort?: DefaultEffortIntent;
}
export interface EffortEditorApi {
  suggest(route: string, modelId: string, name?: string, stagedFacts?: StagedRouteFacts): Promise<SuggestReply>;
  /**
   * Synchronous and side-effect-free from the editor's point of view: it must not await a wire
   * write, because the change has to register before the user can reach the official Save button.
   * The row is named explicitly rather than captured when the seam was built: one seam instance is
   * mounted per DOM row, and the row's identity is what decides the ledger, so the call carries it
   * instead of trusting a closure.
   */
  commit(route: string, modelId: string, write: PendingWrite): void;
  /**
   * Print a suggestion's reference capacities on this row's own official
   * capacity inputs (context window / max output), when the seam sits on a
   * mounted row. The official form's draft holds the values and its own Save
   * persists them, so they never ride the plugin's document write.
   * Fill-only: an input that already holds a positive number keeps it.
   * Optional — a seam without a row (embedders) simply has nowhere to print,
   * and the editor's own fields still hold the numbers.
   */
  fillCapacities?(contextWindow?: number, maxTokens?: number): void;
  readCapacities?(): {
    contextWindow?: number;
    maxTokens?: number;
  };
  /**
   * Not fill-only, unlike {@link fillCapacities}: this is the user typing in the editor, so the
   * value lands over whatever the form held, and `undefined` EMPTIES the input — that is how a
   * capacity goes back to inheriting the catalogue value instead of being pinned to the old
   * number. Keys omitted from `next` are left alone. The official Save still persists, exactly as
   * for {@link fillCapacities}: the form's draft remains the single writer.
   */
  setCapacities?(next: {
    contextWindow?: number | undefined;
    maxTokens?: number | undefined;
  }): void;
  withdraw(route: string, modelId: string): void;
  /**
   * Write one model's reasoningEfforts (unset, disabled, a dict -- or 'keep' to leave it
   * completely untouched) and, when an input intent is supplied, its input-modality declaration in
   * the same mutate. A compat block is written only when one is supplied alongside a dict
   * declaration -- an omitted compat leaves whatever the document already holds untouched.
   */
  writeEfforts(route: string, modelId: string, efforts: EffortWriteIntent, compat?: CompatSuggestion, input?: InputIntent, defaultEffort?: DefaultEffortIntent, imageGen?: ImageGenIntent): Promise<WriteEffortsReply>;
  stageEfforts(route: string, modelId: string, efforts: EffortWriteIntent, compat?: CompatSuggestion, input?: InputModalities, defaultEffort?: DefaultEffortIntent, imageGen?: ImageGenIntent): void;
}
