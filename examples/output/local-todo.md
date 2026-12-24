# A local-first todo for indie hackers

> Capture a task on this device, mark it done, and find it after a reload. No accounts.

Confidence: high.
Read from the idea: personal todo; records. Features you did not mention are not filled in.

Signals: records
Scenario: personal todo
Constraints: local, noAuth

Original idea:

> A local-first todo for indie hackers. No accounts. Capture a task, mark it done, keep it on this device.

## Problem

Tasks fall into tabs and chat drafts. This is a list on one device: capture, mark done, and find it after a reload. It is not a second brain.

## Audience

- indie hacker

Suggested surface: web (inferred, not a requirement)

## Assumptions

- Behavior that is not a functional requirement is out of scope for this version.
- One person, one browser profile.
- Two tabs can overwrite each other. v1 does not promise multi-tab safety.
- Done tasks stay on the list so a mis-tap can be undone. A separate delete is out.
- The idea says the data stays on this device.
- The idea says no accounts.
- The technical approach is a suggestion. You can swap tools, but you cannot relax non-goals or P0.

## Goals

1. Add a task with a non-empty title.
2. Mark it done, and undo that.
3. A reload keeps it. The core path makes no network request and shows no login.

## Non-goals

- No accounts, no sync, no sharing, and no hosted copy.
- No due dates, tags, priorities, or a natural-language inbox. The idea did not ask.
- No native iOS or Android client.
- No payments, subscriptions, or pricing.
- No open-ended chatbot.

## User stories

### US-1 Capture and complete

As an indie hacker, I want to write a task and later mark it done, so that the list matches what I still owe.

### US-2 Still on this device after reload

As an indie hacker, I want to see the same list when I come back, so that this device is the record, not an account.

## Requirements

### FR-1 P0 · Add, complete, undo

Open tasks are obvious. Done tasks stay so undo has somewhere to land. A blank title is not saved.

### FR-2 P0 · Reload keeps the list

Store it on the device. Reload restores the same tasks and states. A failed write is not announced as saved.

### FR-3 P0 · No network and no login

The core path makes no network request and has no account screen.

### FR-4 P0 · Empty input is explicit

Whitespace-only input stops and says what is missing. Do not invent a complete-looking result.

### FR-5 P0 · The result is visible and portable

The main result stays on screen and can be copied or saved locally. A toast that disappears is not the result.

### FR-6 P0 · Failure states the cause

Missing data, denied permission, a timeout, or invalid input shows the cause and a next step. Never fill a failure with invented content.

## Acceptance

- [ ] US-1.1 Given the app is open
- [ ] US-1.2 When I enter a non-empty title and add it
- [ ] US-1.3 Then it shows among open tasks
- [ ] US-1.4 And a title of only spaces is refused
- [ ] US-1.5 When I mark it done
- [ ] US-1.6 Then the done state is visible, and I can undo it
- [ ] US-2.1 Given I added a task
- [ ] US-2.2 When I reload
- [ ] US-2.3 Then the task is still there, with the same done or open state
- [ ] US-2.4 And this path has no sign-in and no network request

## Core objects

### Task

One task.
- `id`
- `title`
- `status`
- `createdAt`
- `completedAt`

## Main flow

1. Open it. There is no sign-in.
2. Type a title. An empty one does not add.
3. The task appears and is written locally.
4. Mark done or undo. Write again.
5. Reload and see the same list.

## Technical approach (suggestion)

- One static page and localStorage is enough. A backend would contradict the idea.
- One line in the UI: clearing site data deletes the list. Do not claim a backup.

## Risks

- **Local data gets wiped.** If localStorage is full or cleared, the loss has to be visible.
- **Two tabs overwrite each other.** v1 accepts last-write-wins and says so.

## Open questions

1. Do you need a separate delete? v1 uses undo instead.

## Milestones

### M0 Test the storage logic first

A fake localStorage locks add, blank-title rejection, reload, complete, and undo.

### M1 Use it for a day

Put your own tasks in it. Write down what hurts. Do not build it yet.

### M2 Sync stays out

Do not add accounts or sync unless the idea itself changes.

## Hand-off

Run `idea-to-spec --prompt` and paste the whole prompt to a coding agent. Do not add “finish the product”.

> Implement P0 only. Do not build non-goals. You may swap the suggested stack, but you may not relax a boundary. On a failed fetch, say so. Do not invent the result.

When confidence is low, the prompt says to ask first. Do not write code from that output.
