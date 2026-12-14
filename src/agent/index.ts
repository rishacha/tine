// The agent's public surface for the rest of the app.
//
// Two rules for callers:
//
//   1. Check `featureState()` before importing anything else from here. The
//      feature is off by default, and nothing agent-specific should load when it
//      is: the worker is only created by `start()`.
//   2. One task at a time (Slice 1). `start()` rejects rather than queuing.
//
// The UI-facing panel (right sidebar / mobile drawer) is Phase 1 Slice 2; this
// entry exists so the transport can be driven and tested without it.

export { AgentHost, AgentUnavailable, sharedAgentHost } from "./host";
export type {
  AgentUnavailableReason,
  SendOptions,
  Task,
  TaskHandlers,
} from "./host";
export {
  AGENT_DEFAULT_MODE,
  AGENT_DEFAULT_MODEL,
  AGENT_ENABLED_KEY,
  AGENT_MODE_KEY,
  AGENT_MODEL_KEY,
  toAgentMode,
} from "./settings";
export type { AgentMode } from "./settings";
export { agentPanelOpen, closeAgentPanel, openAgentPanel, toggleAgentPanel } from "./panel";
export { agentState, publishAgentState } from "./state";
export {
  appendBlock,
  appendLiveReasoning,
  appendLiveText,
  activeConversation,
  activeConversationId,
  addPending,
  addUsage,
  byId,
  clearPending,
  contextFraction,
  conversations,
  deleteConversation,
  finishTool,
  MAX_CONVERSATIONS,
  removePending,
  replaceWithSummary,
  resetConversations,
  selectConversation,
  setBusy,
  setCompacting,
  setLive,
  setMode,
  setModel,
  setRefusal,
  startConversation,
  startTool,
  takePending,
} from "./conversations";
export type {
  AgentBlock,
  Attachment,
  Conversation,
  ConversationUsage,
  LiveTurn,
} from "./conversations";
export {
  agentPanelWidth,
  commitAgentPanelWidth,
  resizeAgentPanel,
} from "./panelSizing";
export {
  contextLabel,
  costLabel,
  currentChoice,
  findModel,
  MAX_PICKER_RESULTS,
  pricePerMillion,
  searchModels,
  tokenLabel,
} from "./models";
export type { ModelChoice } from "./models";
export {
  classify,
  formatBytes,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  readAttachment,
  readAttachments,
} from "./attachments";
export type { AttachmentRefusal, AttachmentResult } from "./attachments";
export { tauriIpc } from "./ipc";
export type { AgentIpc, AccountUsage, Unlisten } from "./ipc";
export type { AgentDelta, FeatureState, FinishReason, StreamEnd, Usage } from "./runtime/protocol";
export { COMPACT_DELTA } from "./runtime/relay";
export type { RuntimeEvent, ToolResult, WireAttachment } from "./runtime/relay";
export {
  HISTORY_VERSION,
  flushHistory,
  historyRows,
  hydrateHistory,
  installHistoryOnce,
  parseRow,
  uninstallHistory,
} from "./history";
export type { HistoryPort, StoredConversation, StoredHistory } from "./history";
export {
  NEVER_AUTO,
  READ_TOOLS,
  WRITE_TOOLS,
  approvalNoteId,
  refusalLabelId,
  toolByName,
  toolLabelId,
  toolPolicies,
  toolsForMode,
} from "./tools";
export type { AgentToolClass, AgentToolPolicy, GraphToolSpec } from "./tools";
export type { ApprovalRequest } from "./runtime/relay";

