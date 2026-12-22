# Conversation tree

The conversation tree is a second view of the same saved chat records. Each node groups one learner turn with the assistant replies that follow it; branches remain independent chat records connected to the message where they forked. Selecting a node opens that session at the corresponding turn, and assistant previews use the same Markdown renderer as the transcript.

The toolbar changes node dimensions, layout direction, and canvas fit. The size preference is stored in local storage. In tree view, “隐藏对话” expands the tree to the available width; “显示对话” restores the transcript.

With a node focused, Tab opens branch choices from that node and Enter opens branch choices from its parent, creating a sibling branch. Arrow keys follow the layout: left/right move parent/child in a horizontal tree and between siblings in a vertical tree; up/down do the inverse.

The plus action on a node creates an explanation branch or opens the existing practice-group setup for a practice branch. Summary and doubt annotations are read and edited through the adaptive-review plugin on both the transcript reply and its tree node.

Deleting remains limited to terminal turns or leaf branches. Removing a node with descendants would invalidate the copied branch context and the session's compaction history, so the server rejects that operation.
