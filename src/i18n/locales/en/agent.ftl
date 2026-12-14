## Settings › Agent (ADR 0081). The key never reaches the webview: Rust stores it
## and answers with a mask at most.
agent-intro = The built-in agent works on this graph with the model you choose. It stays off until you turn it on.
agent-enable-label = Enable the agent
agent-enable-hint = Nothing agent-related is loaded while this is off.
agent-key-label = OpenRouter API key
agent-key-hint = Tine keeps this key outside your graph: not in a page, not in the log, not in an export.
agent-key-placeholder = Paste your key
agent-key-save = Save key
agent-key-clear = Remove key
agent-key-empty = Paste a key first.
agent-key-missing = No key is saved yet. Add one to use the agent.
# $hint (string): a mask such as "sk-o…cdef"; never the key itself.
agent-key-set-store = Saved key { $hint } — saved in Tine.
# $hint (string): a mask such as "sk-o…cdef"; never the key itself.
agent-key-set-environment = Saved key { $hint } — from the TINE_OPENROUTER_KEY environment variable.
agent-key-kept-vault = Kept in your operating system's credential store.
agent-key-kept-file = Kept in an owner-only file in Tine's app data.
# $reason (string): why the saved key could not be read (a locked keychain, an unreadable file).
agent-key-unreadable = Tine cannot read the saved key right now: { $reason }
agent-key-saved = Key saved.
agent-key-removed = Key removed.
agent-model-label = Model
agent-model-hint = An OpenRouter model id, or openrouter/auto to let OpenRouter choose one.
agent-model-saved = Model saved.

## The agent panel (Slice 2). It has no tools yet, so it answers but cannot touch the
## graph — and the panel says so, because a chat that silently cannot see your notes
## is worse than one that tells you why.
agent-panel-title = Agent
agent-panel-close = Close the agent panel
agent-panel-empty = Nothing here yet. Type a message to start.
# The tool half landed with the read tools: it can look things up now, and still
# cannot change anything. Say exactly that.
agent-panel-no-tools-hint = It can read your notes — searching, and reading pages, blocks and journals — but it cannot change anything yet.
agent-panel-placeholder = Type a message
agent-panel-send = Send
agent-panel-stop = Stop
agent-panel-thinking = Waiting for the model…
agent-panel-reasoning = Reasoning
agent-panel-error = Error
agent-panel-unavailable-disabled = The agent is turned off. Turn it on in Settings → Agent.
agent-panel-unavailable-no-key = No OpenRouter key is saved. Add one in Settings → Agent.
agent-panel-unavailable-busy = The agent is already running a task.
agent-panel-open-settings = Open Settings → Agent

## The panel's own controls (Slice 2): conversations, modes, models, attachments and
## the context meter. Every string here is Tine's, so every one is translatable.
agent-panel-new-chat = New conversation
agent-panel-history = History
agent-panel-history-title = Conversations
agent-panel-history-empty = No conversations yet.
agent-panel-history-untitled = New conversation
agent-panel-history-delete = Delete this conversation
agent-panel-history-session-only = History lasts for this window only. Saved history arrives with the agent's task store.
# $count (number): how many messages this conversation holds.
agent-panel-history-count = { NUMBER($count) } messages
agent-mode-label = Mode
agent-mode-plan = Plan
agent-mode-act = Act
agent-mode-plan-hint = Read-only: it says what it would do, and changes nothing.
agent-mode-act-hint = It answers and does the work.
agent-attach = Attach files
# $name (string): the file's name.
agent-attach-remove = Remove { $name }
agent-attach-drop = Drop files to attach them
# $max (number): the most files one message may carry.
agent-attach-too-many = At most { NUMBER($max) } files per message.
agent-attach-too-large = That file is too large to send.
agent-attach-not-supported = Only images and text files can be attached.
agent-attach-unreadable = That file could not be read.
agent-model-search = Search models
agent-model-list-unavailable = The model list could not be loaded. Type a model id instead.
# $id (string): the OpenRouter model id the user typed.
agent-model-use-id = Use “{ $id }”
agent-model-none = No model matches that.
# $size (string): a context window, e.g. "200k".
agent-model-context = { $size } context
# $price (string): USD per million input tokens, already formatted as a decimal.
agent-model-price = ${ $price }/M in
# $input / $output (string): short token counts, e.g. "1.2k".
agent-context-tokens = { $input } in / { $output } out
# $cost (string): a formatted amount, e.g. "$0.0034".
agent-context-cost = { $cost }
# $percent (number): how full the context window is; $size (string): its size.
agent-context-window = { NUMBER($percent) }% of { $size }
agent-compact = Compact
agent-compaction-hint = Summarise this conversation and continue from the summary, freeing context.
agent-compaction-running = Compacting…
agent-compact-summary = Summary
agent-compacted-nothing = There is nothing to compact yet.
agent-vision-warning = The chosen model does not accept images. Pick a vision model, or remove the image.

## The agent's context and spend meter. The bar is the context window; the spend
## figures come from OpenRouter (`agent_account_usage`), so they cover everything the
## key was used for, not only this conversation.
agent-account-total = { $spent } of { $total } credits spent
agent-account-remaining = { $remaining } left on this key
agent-account-key = { $spent } spent on this key
agent-account-free = free tier
agent-account-none = OpenRouter reported no spend for this key
agent-meter-bar-label = Context window used
agent-meter-spend = Spend
agent-meter-spend-reading = Reading…
agent-meter-spend-hint = Ask OpenRouter what this key and this account have spent
agent-meter-spend-failed = Could not read the account: { $reason }

## The graph tools. One row per call, labelled with the tool's name; when it failed,
## the reason is one of these. The read half landed with Slice 2, the write half with
## Phase 2 — a write tool's row is the change the user approved.
agent-tool-read-page = Read page
agent-tool-read-block = Read block
agent-tool-read-journal = Read journal
agent-tool-search = Search notes
agent-tool-run-query = Run a query
agent-tool-backlinks = Find backlinks
agent-tool-list-pages = List pages
agent-tool-insert-blocks = Add blocks
agent-tool-edit-block = Edit block
agent-tool-set-property = Set a property
agent-tool-remove-property = Remove a property
agent-tool-move-block = Move a block
agent-tool-edit-tasks = Change a task
agent-tool-create-page = Create page
agent-tool-rename-page = Rename page
agent-tool-delete-block = Delete block
agent-tool-delete-page = Delete page
agent-tool-unknown = Use a tool
agent-tool-refusal-plan = Plan mode: changes are not allowed
agent-tool-refusal-not-approved = Not approved
agent-tool-refusal-no-graph = No graph is open
agent-tool-refusal-failed = The graph refused the read
agent-tool-refusal-unknown = Not an available tool

## The approval card (Phase 2). A write is put to the user before it runs. The detail
## rows are the model's own arguments — data, shown as it will be sent — so the only
## text here is Tine's: the card's own words, and the note each tool carries.
agent-approval-title = The agent asks to change your notes
agent-approval-detail = What it will send
agent-approval-hint = Nothing is written until you approve.
agent-approval-approve = Approve
agent-approval-deny = Deny
agent-approval-note-write = A change made on an out-of-date reading is refused rather than overwriting your edit.
agent-approval-note-rename = Renaming rewrites every reference to this page, and cannot be undone by the task's undo.
agent-approval-note-delete-block = A delete that would break a reference is refused until you confirm it here.
agent-approval-note-delete-page = The page goes to the trash, so you can bring it back.

## The run bar (Phase 2). A task's writes are one git run, so the whole task can be
## undone at once — `run revert` keeps whatever the user changed after the agent did.
agent-run-hint = Undo everything this task changed. Your own edits since are kept.
agent-run-revert = Undo this task
agent-run-reverted = Undid this task's changes.
agent-run-revert-failed = Could not undo: { $reason }

