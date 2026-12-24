'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
var spawnSync = require('child_process').spawnSync;

var root = path.join(__dirname, '..');

function run(args, extra) {
  return spawnSync(process.execPath, ['src/cli.js'].concat(args), Object.assign({
    cwd: root,
    encoding: 'utf8',
    input: ''
  }, extra || {}));
}

function fetchText(url) {
  return new Promise(function (resolve, reject) {
    http.get(url, function (res) {
      var chunks = [];
      res.on('data', function (chunk) { chunks.push(chunk); });
      res.on('end', function () {
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    }).on('error', reject);
  });
}

function rawStatus(port, requestPath) {
  return new Promise(function (resolve, reject) {
    var socket = require('net').connect(port, '127.0.0.1', function () {
      socket.write('GET ' + requestPath + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
    });
    var data = '';
    socket.on('data', function (chunk) { data += chunk.toString(); });
    socket.on('end', function () { resolve(Number(data.split(' ')[1])); });
    socket.on('error', reject);
  });
}

test('help and version', function () {
  var help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--serve/);
  var version = run(['--version']);
  assert.equal(version.stdout.trim(), require('../package.json').version);
});

test('prompt is pasteable for any agent and refuses a vague idea', function () {
  var help = run(['--help']);
  assert.match(help.stdout, /--prompt/);
  assert.match(help.stdout, /编程助手/);
  var vague = run(['--prompt', '做个app']);
  assert.equal(vague.status, 0);
  assert.match(vague.stderr, /先提问/);
  assert.match(vague.stdout, /不要写代码/);
  assert.match(vague.stdout, /编程助手/);
  assert.doesNotMatch(vague.stdout, /请实现最小可运行版本/);
  var alias = run(['--grok', '我想做一个能自动总结 GitHub PR 的工具']);
  var built = run(['--prompt', '我想做一个能自动总结 GitHub PR 的工具']);
  assert.equal(built.status, 0);
  assert.equal(alias.stdout, built.stdout);
  assert.match(built.stdout, /验收对照/);
  assert.match(built.stdout, /US-1/);
  var both = run(['--json', '--prompt', 'x']);
  assert.notEqual(both.status, 0);
});

test('plain output is the everyday view', function () {
  var help = run(['--help']);
  assert.match(help.stdout, /--plain/);
  var plain = run(['--plain', '我想做一个家庭记账，记下每笔支出，不要登录']);
  assert.equal(plain.status, 0);
  assert.match(plain.stdout, /先不要做/);
  assert.doesNotMatch(plain.stdout, /FR-1/);
  var both = run(['--plain', '--json', 'x']);
  assert.notEqual(both.status, 0);
});

test('json, prompt conflict, and unknown flag', function () {
  var json = run(['--json', '我想做一个能自动总结 GitHub PR 的工具']);
  assert.equal(json.status, 0);
  var parsed = JSON.parse(json.stdout);
  assert.equal(parsed.analysis.domain, 'github-pr');
  var both = run(['--json', '--prompt', 'x']);
  assert.notEqual(both.status, 0);
  var unknown = run(['--nope']);
  assert.notEqual(unknown.status, 0);
});

test('stdin and --out', function () {
  var piped = run(['--json'], { input: '我想做一个能自动总结 GitHub PR 的工具\n' });
  assert.equal(piped.status, 0);
  assert.equal(JSON.parse(piped.stdout).name, '自动总结 GitHub PR');
  var target = path.join(os.tmpdir(), 'idea-to-spec-' + process.pid + '.md');
  var written = run(['--out', target, '我想做一个能自动总结 GitHub PR 的工具']);
  assert.equal(written.status, 0);
  assert.match(written.stderr, /wrote/);
  assert.match(fs.readFileSync(target, 'utf8'), /GitHub PR/);
  fs.unlinkSync(target);
});

test('strict mode rejects a vague idea', function () {
  var soft = run(['做个app']);
  assert.equal(soft.status, 0);
  assert.match(soft.stderr, /置信度低/);
  var hard = run(['--strict', '做个app']);
  assert.equal(hard.status, 2);
  assert.match(hard.stdout, /开放问题/);
});

test('missing idea explains itself', function () {
  var result = run([]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /缺少想法/);
});

test('demo server serves the page and hides dotfiles', async function () {
  var child = spawn(process.execPath, ['src/cli.js', '--serve', '0'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  var buf = '';
  var url = await new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { reject(new Error('no listen\n' + buf)); }, 5000);
    function onData(chunk) {
      buf += chunk.toString();
      var match = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    }
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', function (code) { reject(new Error('exit ' + code + '\n' + buf)); });
  });
  try {
    var demo = await fetchText(url + '/examples/demo.html');
    assert.equal(demo.status, 200);
    assert.match(demo.body, /idea-to-spec/);
    var source = await fetchText(url + '/src/spec.js');
    assert.equal(source.status, 200);
    assert.match(source.body, /compileSpec/);
    var port = Number(url.split(':').pop());
    assert.equal(await rawStatus(port, '/.gitignore'), 404);
    assert.equal(await rawStatus(port, '/%2e%2e/package.json'), 404);
    assert.equal(await rawStatus(port, '/examples/../../package.json'), 404);
  } finally {
    child.kill('SIGTERM');
  }
});
