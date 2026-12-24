# Changelog

## 0.1.2

- 提示词给任何编程助手，不绑定 Grok。`--grok` 仍是 `--prompt` 的别名。
- 浏览器演示的按钮改为「复制提示词」。

## 0.1.1

- `--grok`（同 `--prompt`）输出可直接粘贴给 Grok 的提示词：先做验收对照，再写最小实现，不做非目标。
- 置信度低时，提示词要求先提问，不要写代码。
- 浏览器演示增加「复制给 Grok」。

## 0.1.0

- Replace the fixed template. The same sentence no longer produces a spec about this tool.
- Add an offline, deterministic compiler (`src/spec.js`) shared by the CLI and the browser demo.
- Specs now follow the idea: stories, acceptance checks, requirements, non-goals, risks, milestones, and a hand-off prompt.
- Add `package.json`, `node --test`, checked-in examples, and CI.
