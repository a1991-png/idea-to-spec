'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var spec = require('../src/spec');
var examples = require('../scripts/render-examples');

var root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8').trim();
}

test('version matches package.json', function () {
  var pkg = require('../package.json');
  assert.equal(pkg.version, spec.VERSION);
});

test('compiler source can be inlined into HTML', function () {
  assert.equal(fs.readFileSync(path.join(root, 'src', 'spec.js'), 'utf8').includes('</script>'), false);
});

test('github pull request idea becomes a buildable spec', function () {
  var idea = read('examples/ideas/github-pr.txt');
  var compiled = spec.compileSpec(idea);
  var md = spec.renderMarkdown(compiled);
  assert.equal(compiled.name, '自动总结 GitHub PR');
  assert.equal(compiled.confidence, 'high');
  assert.equal(compiled.analysis.domain, 'github-pr');
  assert.ok(compiled.problem.length > 20);
  assert.match(md, /## 问题\n\n评审/);
  assert.match(md, /不合并/);
  assert.match(md, /404/);
  assert.match(md, /未提及/);
  assert.match(md, /diff/);
  assert.match(md, /US-1/);
  assert.match(md, /FR-1/);
  assert.doesNotMatch(md, /方便和 Grok 同步/);
  assert.doesNotMatch(md, /减少开发前的模糊地带/);
  assert.ok(compiled.requirements.every(function (item) { return item.detail.trim().length > 10; }));
});

test('expiry monitor stays specific and refuses internal targets', function () {
  var compiled = spec.compileSpec(read('examples/ideas/expiry-monitor.txt'));
  var md = spec.renderMarkdown(compiled);
  assert.equal(compiled.name, '网站到期和 SSL 证书监控');
  assert.equal(compiled.confidence, 'high');
  assert.equal(compiled.analysis.domain, 'monitor');
  assert.match(md, /169\.254\.169\.254/);
  assert.match(md, /30、14、7、1/);
  assert.match(md, /邮件/);
  assert.match(md, /SSRF|私网/);
});

test('english local todo keeps the constraints', function () {
  var compiled = spec.compileSpec(read('examples/ideas/local-todo.txt'));
  var md = spec.renderMarkdown(compiled);
  assert.equal(compiled.language, 'en');
  assert.equal(compiled.name, 'A local-first todo for indie hackers');
  assert.equal(compiled.confidence, 'high');
  assert.equal(compiled.analysis.domain, 'todo');
  assert.match(md, /## Non-goals/);
  assert.match(md, /account/i);
  assert.match(md, /localStorage/);
  assert.match(md, /network/i);
});

test('plain language keeps the decision and drops the ids', function () {
  var compiled = spec.compileSpec('我想做一个家庭记账，记下每笔支出，不要登录');
  var plain = spec.renderPlain(compiled);
  assert.match(plain, /谁会用/);
  assert.match(plain, /先不要做/);
  assert.match(plain, /不要登录|账号/);
  assert.doesNotMatch(plain, /FR-1|US-1/);
  var vague = spec.renderPlain(spec.compileSpec('做个app'));
  assert.match(vague, /不要写代码/);
});

test('a vague idea is not a build contract', function () {
  var compiled = spec.compileSpec('做个app');
  var md = spec.renderMarkdown(compiled);
  assert.equal(compiled.confidence, 'low');
  assert.equal(compiled.requirements.length, 1);
  assert.match(md, /不要写代码|不要实现|开放问题/);
  assert.doesNotMatch(md, /方便和 Grok/);
});

test('quoted name is kept', function () {
  var compiled = spec.compileSpec('做一个叫「ShipNote」的发布说明生成器');
  assert.equal(compiled.name, 'ShipNote');
});

test('no-login is a non-goal, not a feature to build', function () {
  var compiled = spec.compileSpec('一个笔记工具，不要登录');
  assert.ok(compiled.nonGoals.some(function (line) { return /登录|账号|account/.test(line); }));
  assert.equal(compiled.requirements.some(function (item) {
    return item.priority === 'P0' && /登录页|做登录|sign-up/.test(item.title + item.detail);
  }), false);
});

test('PRD does not mean pull request', function () {
  var compiled = spec.compileSpec('Write a PRD for the onboarding emails');
  assert.notEqual(compiled.analysis.domain, 'github-pr');
});

test('same idea is deterministic and prompt stays bounded', function () {
  var idea = read('examples/ideas/github-pr.txt');
  var a = spec.renderMarkdown(spec.compileSpec(idea));
  var b = spec.renderMarkdown(spec.compileSpec(idea));
  assert.equal(a, b);
  var prompt = spec.renderPrompt(spec.compileSpec(idea));
  assert.match(prompt, /P0/);
  assert.match(prompt, /GitHub PR/);
  assert.match(prompt, /编程助手/);
  assert.match(prompt, /验收对照/);
  assert.doesNotMatch(prompt, /粘贴到 Grok|粘贴给 Grok/);
  assert.ok(prompt.length < 40000);
  assert.equal(prompt.split('你是实现者').length, 2);
  var vague = spec.renderPrompt(spec.compileSpec('做个app'));
  assert.match(vague, /不要写代码/);
  assert.doesNotMatch(vague, /请实现最小可运行版本/);
});

test('checked-in examples and demo match the compiler', function () {
  var disk = examples.readDisk();
  var outputs = examples.buildOutputs(disk);
  Object.keys(outputs).forEach(function (rel) {
    var actual = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(actual, outputs[rel], rel + ' is stale; run npm run examples');
  });
  disk.ideas.forEach(function (idea) {
    assert.ok(disk.demo.includes(idea.text), idea.file);
  });
  assert.match(disk.demo, /复制说明/);
  assert.match(disk.demo, /renderPlain/);
  assert.match(disk.demo, /renderPrompt/);
});
