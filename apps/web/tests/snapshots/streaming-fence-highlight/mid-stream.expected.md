- main:
  - navigation "Session hierarchy":
    - button "Stream one TypeScript fence for" [disabled]
  - button "Download session log":
    - img
  - button "Open right sidebar":
    - img
  - tablist:
    - tab "Chat" [selected]
    - tab "Trajectory"
  - text: Stream one TypeScript fence for the highlighting snapshot. {{clock}}
  - button "Copy":
    - img
  - button "Edit message":
    - img
  - button "Re-run this turn":
    - img
  - text: ts
  - button "Copy"
  - code: "const first: number = 1 const second = \"two\" let tail"
  - status: Deep diving...
  - textbox "Message or run a task, / commands, @ files or sessions"
  - button "Add files or run commands":
    - img
  - 'button "Mode: Agent"': Agent
  - button "Remote control":
    - img
  - button "Select model, current streaming-fence-highlight-test/streaming-fence":
    - text: streaming-fence-highlight-test/streaming-fence
    - img
  - button "Dictate"
  - button "Stop generating"
  - 'button "Total time: {{elapsed}}"': {{elapsed}}
  - img
  - text: In place · undoable
  - complementary "Overview":
    - button "Overview" [expanded]:
      - img
      - text: Overview
      - img
    - menuitem "Review":
      - img
      - text: Review
    - menuitem "Files":
      - img
      - text: Files
    - menuitem "Git Control":
      - img
      - text: Git Control
    - menuitem "Terminal":
      - img
      - text: Terminal
    - menuitem "Context":
      - text: Context
      - img
    - menuitem "Servers 0":
      - img
      - text: Servers 0
      - img
    - menuitem "Background Tasks 0":
      - img
      - text: Background Tasks 0
      - img

---

{
  "language": "ts",
  "pre": {
    "className": "shiki css-variables",
    "style": "background-color: var(--shiki-background); color: var(--shiki-foreground);",
    "tabIndex": "0"
  },
  "lines": [
    [
      {
        "text": "const",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " first",
        "style": "color: var(--shiki-token-constant);"
      },
      {
        "text": ":",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " number",
        "style": "color: var(--shiki-token-constant);"
      },
      {
        "text": " =",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " 1",
        "style": "color: var(--shiki-token-constant);"
      }
    ],
    [
      {
        "text": "const",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " second",
        "style": "color: var(--shiki-token-constant);"
      },
      {
        "text": " =",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " \"two\"",
        "style": "color: var(--shiki-token-string-expression);"
      }
    ],
    [
      {
        "text": "let",
        "style": "color: var(--shiki-token-keyword);"
      },
      {
        "text": " tail",
        "style": "color: var(--shiki-foreground);"
      }
    ]
  ]
}
