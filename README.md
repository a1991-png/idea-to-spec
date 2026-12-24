# idea-to-spec

写代码之前，把一句模糊的想法收成技术规格、用户故事和验收标准。给独立开发者和小团队用。

它离线运行，没有依赖，也不调用模型。同一句话每次输出一样，所以规格可以被测试，而不是每次润色成不同的样子。

它不会把任何想法扩写成一份看起来很满的 PRD。没写到的功能会进非目标或开放问题。句子太短时，它拒绝装成开工合同。

`--plain` 打出白话说明：谁会用、做成什么样、先不要做、还没定。`--prompt` 打出一段提示词，整段粘贴给任何编程助手即可。助手被要求先对照验收标准，再只做 P0。想法太短时，两份输出都会要求先把话说清楚，而不是开工。

不会用命令行的话，用浏览器打开 [`examples/demo.html`](examples/demo.html)。页面和命令行是同一份结果。

## 安装

需要 Node.js 18 或更新版本。没有要安装的包。

```bash
git clone https://github.com/a1991-png/idea-to-spec.git
cd idea-to-spec
node src/cli.js "我想做一个能自动总结 GitHub PR 的工具"
```

可选地挂到 PATH：

```bash
npm link
idea-to-spec --help
```

## 命令行

```bash
node src/cli.js [选项] "<想法>"
echo "<想法>" | node src/cli.js
```

| 选项 | 作用 |
| --- | --- |
| `-o, --out <file>` | 写入文件。路径打印在 stderr，不污染 stdout |
| `-j, --json` | 输出 JSON |
| `-p, --prompt` | 输出可粘贴给编程助手的提示词。`--grok` 是同一个选项 |
| `--plain` | 用白话输出：谁会用、做成什么样、先不要做、还没定 |
| `-l, --lang <auto\|zh\|en>` | 强制输出语言。默认按原话判断 |
| `--strict` | 置信度为低时退出码 2 |
| `--serve [port]` | 打开浏览器演示，默认端口 4173 |
| `-h`, `-v` | 帮助、版本 |

浏览器演示和命令行用的是同一份 [`src/spec.js`](src/spec.js)。不要在 HTML 里再写一套规则。

```bash
node src/cli.js --serve
```

也可以直接打开 [`examples/demo.html`](examples/demo.html)。如果页面说编译器没有加载，用上面的命令，不要用会拦本地脚本的方式打开。

## 输出里有什么

一份规格固定包含：问题、目标用户、假设、目标、非目标、用户故事、功能需求、验收标准、核心对象、关键流程、技术方案（建议）、风险、开放问题、里程碑。

三个可以直接读的例子：

- [GitHub PR 摘要](examples/output/github-pr.md)
- [证书和域名到期](examples/output/expiry-monitor.md)
- [本机待办](examples/output/local-todo.md)

「技术方案」整段都可以换掉。非目标和 P0 不能放宽。外部数据失败时要说明原因，不能编造。

## 提示词

```bash
node src/cli.js --prompt "我想做一个能自动总结 GitHub PR 的工具"
```

把 stdout 整段贴给编程助手，不要再加「帮我把产品做完整」。工具本身不调用任何模型。同一段提示词给任何助手，不绑定某一家。它要求三件事，按这个顺序：

1. 验收对照：每一条 `US-n.m` 对应哪个测试
2. 最小可运行的代码
3. 故意没做的非目标

`--prompt` 和 `--grok` 是同一个输出。置信度低时，stderr 会说明这是提问清单，提示词本身也要求先提问、不要写代码。先改原话再生成。`--strict` 会用退出码 2 拦住它。

## 测试

```bash
node --test
```

没有网络，也没有第三方包。测试锁住三件事：例子和编译器一致、模糊输入不会变成功能清单、演示服务不会把点文件送出去。

改了 `src/spec.js` 或 `examples/demo.html` 的页面之后：

```bash
npm run examples
node --test
```

`examples/demo.html` 里 `SPEC:START` 和 `SPEC:END` 之间的脚本是生成的。改规则请改 `src/spec.js`。

## 目录

```
src/spec.js            编译器，CLI 和浏览器共用
src/cli.js             命令行和本地演示服务
examples/demo.html     浏览器演示（内嵌同一份编译器）
examples/ideas         示例原话
examples/output        示例规格，测试会核对
test                   node --test
```

## 许可证

[MIT](LICENSE)
