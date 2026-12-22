# Your first task

Try a read-only run in a test workspace with a model configured in DSH. For a walkthrough without using a model, see the [product tour](./screenshots). For the full flow from workspace and design to batch execution, see [Workflow](./workflow).

## Create the card

1. Open Board, select the test workspace and click **＋** in Todo.
2. Enter “Verify read-only execution” as the title and “Reply only with OK. Do not modify any files.” as the prompt.
3. Select read-only permission, add “Reply is OK and no files changed” to the checklist and save.

<img src="/screenshots/ui-new-task.png" alt="The new task dialog separates workspace and run settings from the description, prompt and acceptance checklist" width="1280" height="720">

Manual execution is the default. Choose a one-time run or a recurring schedule to run later. Only Todo tasks run automatically. Clicking outside leaves the form open. Press Esc to cancel or Cmd/Ctrl + Enter to create the card.

## Run and review

Open the card, verify the workspace, model and permissions, then select Run now. Model usage may incur charges. Open the linked session for the reply and check Timeline for start and end times.

Successful runs move to In review. Verify the reply and file changes, check the criterion and select Accept. If the result is wrong, select Send back, explain why and [run it again](./execution).

## Collect more tasks

Open Projects and scan the test workspace. Return to its board to check the cards and source sessions. A scan can return no new cards if there is no matching work. It does not start a run.
