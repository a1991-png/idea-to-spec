#!/usr/bin/env node
'use strict';

var fs = require('fs');
var http = require('http');
var path = require('path');
var spec = require('./spec');

var ROOT = path.resolve(__dirname, '..');
var HELP = [
  'idea-to-spec — 把一句话想法编译成可开工的规格',
  '',
  '离线、零依赖、不调用模型。同一句话每次输出相同。',
  '',
  '用法:',
  '  idea-to-spec [选项] "<想法>"',
  '  echo "<想法>" | idea-to-spec',
  '',
  '选项:',
  '  -o, --out <file>     把结果写入文件（日志走 stderr）',
  '  -j, --json           输出 JSON',
  '  -p, --prompt         输出可粘贴给编程助手的提示词',
  '      --grok           同 --prompt',
  '      --plain          用白话输出，不用看编号',
  '  -l, --lang <auto|zh|en>',
  '      --strict         置信度为低时以状态码 2 退出',
  '      --serve [port]   在本机打开浏览器演示（默认 4173）',
  '  -h, --help',
  '  -v, --version',
  '',
  '例子:',
  '  node src/cli.js "我想做一个能自动总结 GitHub PR 的工具"',
  '  node src/cli.js --prompt "我想做一个能自动总结 GitHub PR 的工具"',
  '  node src/cli.js --serve',
  ''
].join('\n');

function parseArgs(argv) {
  var out = {
    idea: [],
    json: false,
    prompt: false,
    plain: false,
    lang: 'auto',
    out: null,
    serve: false,
    port: 4173,
    help: false,
    version: false,
    strict: false
  };
  for (var i = 0; i < argv.length; i++) {
    var arg = argv[i];
    if (arg === '-h' || arg === '--help') out.help = true;
    else if (arg === '-v' || arg === '--version') out.version = true;
    else if (arg === '-j' || arg === '--json') out.json = true;
    else if (arg === '-p' || arg === '--prompt' || arg === '--grok') out.prompt = true;
    else if (arg === '--plain') out.plain = true;
    else if (arg === '--strict') out.strict = true;
    else if (arg === '--serve') {
      out.serve = true;
      if (argv[i + 1] && /^\d+$/.test(argv[i + 1])) out.port = Number(argv[++i]);
    } else if (arg === '-l' || arg === '--lang') {
      if (!argv[i + 1] || argv[i + 1].charAt(0) === '-') throw new Error('--lang 需要 auto、zh 或 en');
      out.lang = argv[++i];
    } else if (arg === '-o' || arg === '--out') {
      if (!argv[i + 1] || argv[i + 1].charAt(0) === '-') throw new Error('--out 需要文件路径');
      out.out = argv[++i];
    } else if (arg === '--') {
      out.idea = out.idea.concat(argv.slice(i + 1));
      break;
    } else if (arg.charAt(0) === '-') {
      throw new Error('未知参数 ' + arg);
    } else {
      out.idea.push(arg);
    }
  }
  var modes = [out.json, out.prompt, out.plain].filter(Boolean).length;
  if (modes > 1) throw new Error('--json、--prompt、--plain 只能选一个');
  if (['auto', 'zh', 'en'].indexOf(out.lang) === -1) throw new Error('--lang 只能是 auto、zh 或 en');
  if (!Number.isInteger(out.port) || out.port < 0 || out.port > 65535) throw new Error('--serve 端口无效');
  return out;
}

function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise(function (resolve, reject) {
    var chunks = [];
    process.stdin.on('data', function (chunk) { chunks.push(chunk); });
    process.stdin.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    process.stdin.on('error', reject);
  });
}

var TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function isHidden(rel) {
  return rel.split(/[\\/]/).some(function (part) { return part.charAt(0) === '.'; });
}

function serve(port) {
  var root = fs.realpathSync(ROOT);
  var server = http.createServer(function (req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    var pathname;
    try {
      pathname = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch (err) {
      res.writeHead(400);
      res.end('bad path');
      return;
    }
    if (pathname.indexOf('\0') !== -1) {
      res.writeHead(400);
      res.end('bad path');
      return;
    }
    if (pathname === '/') {
      res.writeHead(302, { Location: '/examples/demo.html' });
      res.end();
      return;
    }
    var rel = pathname.replace(/^\/+/, '');
    if (!rel || isHidden(rel)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    var full = path.resolve(root, rel);
    if (full !== root && full.indexOf(root + path.sep) !== 0) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    fs.realpath(full, function (err, real) {
      if (err || (real !== root && real.indexOf(root + path.sep) !== 0)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      fs.stat(real, function (statErr, stat) {
        if (statErr || !stat.isFile()) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        var type = TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(real).pipe(res);
      });
    });
  });
  server.listen(port, '127.0.0.1', function () {
    var addr = server.address();
    console.log('demo http://127.0.0.1:' + addr.port + '/examples/demo.html');
  });
  return server;
}

function render(idea, args) {
  var compiled = spec.compileSpec(idea, { lang: args.lang === 'auto' ? undefined : args.lang });
  var text = args.prompt
    ? spec.renderPrompt(compiled)
    : args.json
      ? JSON.stringify(compiled, null, 2) + '\n'
      : args.plain
        ? spec.renderPlain(compiled)
        : spec.renderMarkdown(compiled);
  return { compiled: compiled, text: text };
}

async function main() {
  var args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(spec.VERSION + '\n');
    return;
  }
  if (args.serve) {
    serve(args.port);
    return;
  }
  var idea = args.idea.join(' ').trim();
  if (!idea) idea = (await readStdin()).trim();
  if (!idea) {
    process.stderr.write('缺少想法。\n\n' + HELP);
    process.exitCode = 1;
    return;
  }
  var result = render(idea, args);
  if (result.compiled.confidence === 'low') {
    process.stderr.write(args.prompt
      ? '置信度低：提示词会要求先提问，不要拿去写代码。\n'
      : '置信度低：这是提问清单，不是开工合同。\n');
    if (args.strict) process.exitCode = 2;
  }
  if (args.out) {
    var target = path.resolve(args.out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, result.text);
    process.stderr.write('wrote ' + target + '\n');
  } else {
    process.stdout.write(result.text);
  }
}

main().catch(function (err) {
  process.stderr.write(String(err && err.message ? err.message : err) + '\n');
  process.exitCode = 1;
});
