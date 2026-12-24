'use strict';

var fs = require('fs');
var path = require('path');
var spec = require('../src/spec');

var ROOT = path.resolve(__dirname, '..');

function injectSpec(html, source) {
  var re = /\/\* SPEC:START \*\/[\s\S]*?\/\* SPEC:END \*\//;
  if (!re.test(html)) throw new Error('examples/demo.html is missing SPEC markers');
  return html.replace(re, function () {
    return '/* SPEC:START */\n' + source.trim() + '\n/* SPEC:END */';
  });
}

function buildOutputs(files) {
  var disk = files || readDisk();
  var out = {};
  disk.ideas.forEach(function (idea) {
    var base = path.basename(idea.file, '.txt');
    var compiled = spec.compileSpec(idea.text);
    out['examples/output/' + base + '.md'] = spec.renderMarkdown(compiled);
  });
  out['examples/demo.html'] = injectSpec(disk.demo, disk.source);
  return out;
}

function readDisk() {
  var ideaDir = path.join(ROOT, 'examples', 'ideas');
  var ideas = fs.readdirSync(ideaDir).filter(function (name) { return name.endsWith('.txt'); }).sort().map(function (name) {
    return {
      file: name,
      text: fs.readFileSync(path.join(ideaDir, name), 'utf8').trim()
    };
  });
  return {
    ideas: ideas,
    demo: fs.readFileSync(path.join(ROOT, 'examples', 'demo.html'), 'utf8'),
    source: fs.readFileSync(path.join(ROOT, 'src', 'spec.js'), 'utf8')
  };
}

function renderAll() {
  var outputs = buildOutputs();
  Object.keys(outputs).forEach(function (rel) {
    var target = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, outputs[rel]);
    process.stdout.write(rel + '\n');
  });
}

if (require.main === module) renderAll();

module.exports = {
  injectSpec: injectSpec,
  buildOutputs: buildOutputs,
  readDisk: readDisk
};
