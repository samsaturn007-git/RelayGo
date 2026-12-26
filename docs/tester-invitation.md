# Try a handoff in a test project

**Can you finish a coding task in a different agent without repeating the setup?**

RelayGo can carry a conversation, the last reported checklist, recent checks and changed paths between Claude Code and Codex.

Try it in a small test project with Node.js 24 or newer. From the test project, run `npx relaygo install both --context --project`. This adds skills and local hooks for the project. Review the new hooks in both clients, including `/hooks` in Codex.

1. Ask Claude Code to add a failing test. In a follow-up message give it one constraint, such as keeping the public API stable.
2. Edit a file yourself after Claude replies.
3. Open Codex in the same checkout. Reply `yes relay` when it offers the task. Some Codex versions show the question after your first message. For the terminal question before launch, see the personal Zsh or Bash installation in the README.

Did the second agent remember your constraint, preserve your edit and pick the right next step? What context did you still have to repeat?

RelayGo keeps filtered prompts and replies in your home directory. Accepting shares retained context with the receiving client and its provider. Use test data without secrets. Your usual agent usage applies. Please share only a redacted description of the result. Remove the test setup with `npx relaygo uninstall both --project`.
