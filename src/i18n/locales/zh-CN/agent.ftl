## 设置 › 智能体（ADR 0081）。密钥不会进入 WebView：由 Rust 保存，最多只回传掩码。
agent-intro = 内置智能体会用你选择的模型处理当前图谱。在你开启之前，它始终保持关闭。
agent-enable-label = 启用智能体
agent-enable-hint = 关闭时不会加载任何与智能体相关的代码。
agent-key-label = OpenRouter API 密钥
agent-key-hint = Tine 会把此密钥保存在图谱之外：不写入页面、不写入日志、不包含在导出中。
agent-key-placeholder = 粘贴你的密钥
agent-key-save = 保存密钥
agent-key-clear = 移除密钥
agent-key-empty = 请先粘贴密钥。
agent-key-missing = 尚未保存密钥。添加后即可使用智能体。
agent-key-set-store = 已保存密钥 { $hint } — 由 Tine 保存。
agent-key-set-environment = 已保存密钥 { $hint } — 来自 TINE_OPENROUTER_KEY 环境变量。
agent-key-kept-vault = 保存在操作系统的凭据存储中。
agent-key-kept-file = 保存在 Tine 应用数据目录下一个仅本人可读的文件中。
agent-key-unreadable = Tine 当前无法读取已保存的密钥：{ $reason }
agent-key-saved = 密钥已保存。
agent-key-removed = 密钥已移除。
agent-model-label = 模型
agent-model-hint = 一个 OpenRouter 模型 ID，或使用 openrouter/auto 让 OpenRouter 自动选择。
agent-model-saved = 模型已保存。

## 智能体面板（Slice 2）。目前还没有任何工具：可以回答，但无法改动图谱。面板会直说，
## 因为一个默默看不到你笔记的对话窗口，比一个告诉你原因的更糟。
agent-panel-title = 智能体
agent-panel-close = 关闭智能体面板
agent-panel-empty = 还没有内容。输入一条消息即可开始。
agent-panel-no-tools-hint = 它可以读取你的笔记——搜索，以及读取页面、块和日记——但目前还不能修改任何内容。
agent-panel-placeholder = 输入消息
agent-panel-send = 发送
agent-panel-stop = 停止
agent-panel-thinking = 正在等待模型…
agent-panel-reasoning = 推理
agent-panel-error = 错误
agent-panel-unavailable-disabled = 智能体已关闭。请在“设置 → 智能体”中开启。
agent-panel-unavailable-no-key = 尚未保存 OpenRouter 密钥。请在“设置 → 智能体”中添加。
agent-panel-unavailable-busy = 智能体已经在运行一个任务。
agent-panel-open-settings = 打开“设置 → 智能体”

## 面板自身的控件（Slice 2）：对话、模式、模型、附件与上下文计量。
agent-panel-new-chat = 新建对话
agent-panel-history = 历史记录
agent-panel-history-title = 对话
agent-panel-history-empty = 还没有对话。
agent-panel-history-untitled = 新对话
agent-panel-history-delete = 删除此对话
agent-panel-history-session-only = 历史记录仅在本次窗口内有效。可保存的历史将随智能体的任务存储一起提供。
agent-panel-history-count = { NUMBER($count) } 条消息
agent-mode-label = 模式
agent-mode-plan = 规划
agent-mode-act = 执行
agent-mode-plan-hint = 只读：说明它会怎么做，但不做任何改动。
agent-mode-act-hint = 它会回答并实际执行。
agent-attach = 添加文件
agent-attach-remove = 移除 { $name }
agent-attach-drop = 将文件拖放到此处即可添加
agent-attach-too-many = 每条消息最多 { NUMBER($max) } 个文件。
agent-attach-too-large = 该文件太大，无法发送。
agent-attach-not-supported = 只能添加图片和文本文件。
agent-attach-unreadable = 无法读取该文件。
agent-model-search = 搜索模型
agent-model-list-unavailable = 无法加载模型列表。请改为直接输入模型 ID。
agent-model-use-id = 使用“{ $id }”
agent-model-none = 没有匹配的模型。
agent-model-context = { $size } 上下文
agent-model-price = 输入 ${ $price }/M
agent-context-tokens = 输入 { $input } / 输出 { $output }
agent-context-cost = { $cost }
agent-context-window = 占 { $size } 的 { NUMBER($percent) }%
agent-compact = 压缩
agent-compaction-hint = 总结此对话并从摘要继续，以释放上下文。
agent-compaction-running = 正在压缩…
agent-compact-summary = 摘要
agent-compacted-nothing = 目前还没有可压缩的内容。
agent-vision-warning = 当前模型不支持图片输入。请选择支持视觉的模型，或移除该图片。

## 智能体的上下文与花费计量。进度条是上下文窗口；花费数字来自 OpenRouter
## （agent_account_usage），因此覆盖该密钥的全部用量，而不仅是本对话。
agent-account-total = 已花费 { $spent }（共 { $total } 额度）
agent-account-remaining = 此密钥剩余 { $remaining }
agent-account-key = 此密钥已花费 { $spent }
agent-account-free = 免费额度
agent-account-none = OpenRouter 未报告此密钥的用量
agent-meter-bar-label = 已使用的上下文窗口
agent-meter-spend = 花费
agent-meter-spend-reading = 读取中…
agent-meter-spend-hint = 向 OpenRouter 查询此密钥与账户的已花费金额
agent-meter-spend-failed = 无法读取账户信息：{ $reason }

## 图谱工具。每次调用一行，标出工具名；失败时显示下列原因之一。读取部分随 Slice 2 落地，
## 写入部分随 Phase 2 落地 —— 写入工具的那一行就是用户批准的那次修改。
agent-tool-read-page = 读取页面
agent-tool-read-block = 读取块
agent-tool-read-journal = 读取日记
agent-tool-search = 搜索笔记
agent-tool-run-query = 运行查询
agent-tool-backlinks = 查找反向链接
agent-tool-list-pages = 列出页面
agent-tool-insert-blocks = 添加块
agent-tool-edit-block = 编辑块
agent-tool-set-property = 设置属性
agent-tool-remove-property = 删除属性
agent-tool-move-block = 移动块
agent-tool-edit-tasks = 修改任务
agent-tool-create-page = 创建页面
agent-tool-rename-page = 重命名页面
agent-tool-delete-block = 删除块
agent-tool-delete-page = 删除页面
agent-tool-unknown = 使用工具
agent-tool-refusal-plan = 规划模式：不允许修改
agent-tool-refusal-not-approved = 未获批准
agent-tool-refusal-no-graph = 未打开任何图谱
agent-tool-refusal-failed = 图谱拒绝了该读取
agent-tool-refusal-unknown = 不是可用的工具

## 批准卡片（Phase 2）。写入操作在执行前先交给用户确认。详情行是模型自己的参数 ——
## 按原样发送的数据 —— 因此这里只有 Tine 的文字：卡片本身的话，以及每个工具的提示。
agent-approval-title = 智能体请求修改你的笔记
agent-approval-detail = 将要发送的内容
agent-approval-hint = 在你批准之前不会写入任何内容。
agent-approval-approve = 批准
agent-approval-deny = 拒绝
agent-approval-note-write = 基于过期读取的修改会被拒绝，而不会覆盖你的编辑。
agent-approval-note-rename = 重命名会改写对该页面的所有引用，且无法通过任务的撤销恢复。
agent-approval-note-delete-block = 若删除会破坏引用，则会先被拒绝，直到你在此确认。
agent-approval-note-delete-page = 页面会移入回收站，因此可以恢复。

## 运行栏（Phase 2）。一个任务的写入属于同一次 git 运行，因此可以整体撤销 ——
## `run revert` 会保留智能体之后你所做的修改。
agent-run-hint = 撤销此任务所做的全部修改。你之后的编辑会保留。
agent-run-revert = 撤销此任务
agent-run-reverted = 已撤销此任务的修改。
agent-run-revert-failed = 无法撤销：{ $reason }

