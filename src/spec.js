/**
 * idea-to-spec compiler.
 *
 * Offline and deterministic. It does not call a model and it does not invent
 * a product the sentence did not ask for. A few shapes (PR summary, expiry
 * monitor, personal todo) have tighter packs. Everything else is assembled
 * only from words that are actually in the idea.
 *
 * The CLI and the browser demo both load this file. Keep it free of Node APIs.
 *
 * renderPrompt() is the text you paste to a coding agent. It asks for the smallest
 * running version and a test per acceptance check. Low confidence asks
 * questions instead of requesting code. This file does not call a model.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.IdeaToSpec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '0.1.3';

  var ZH_LEADS = [
    '请帮我做一款', '请帮我做一个', '请帮我做个', '请帮我做',
    '帮我做一款', '帮我做一个', '帮我做个', '帮我做',
    '我想要做一个', '我想做一个', '我想做个', '我想做一款', '我想做',
    '我要做一个', '我要做个', '我要做',
    '想要做一个', '想做一个', '想做个',
    '做一款', '做一个', '做个',
    '开发一个', '开发一款', '写一个', '搭建一个', '设计一个', '实现一个',
    '需要一个', '希望有一个'
  ];

  var EN_LEADS = [
    'please help me build a ', 'please help me build an ',
    'please help me create a ', 'please help me create an ',
    'help me build a ', 'help me build an ',
    'i want to build a ', 'i want to build an ',
    'i want to create a ', 'i want to create an ',
    'i want to make a ', 'i want to make an ',
    "i'd like to build a ", "i'd like to create a ",
    'build a ', 'build an ', 'create a ', 'create an ', 'make a ', 'make an '
  ];

  var BOUNDED = {
    ai: 1, cli: 1, web: 1, ios: 1, sms: 1, api: 1, url: 1, gpt: 1,
    ssl: 1, note: 1, task: 1, todo: 1, review: 1
  };

  var DOMAIN_LABELS = {
    'github-pr': { zh: 'GitHub PR 摘要', en: 'GitHub PR summary' },
    monitor: { zh: '站点到期监控', en: 'site expiry monitor' },
    todo: { zh: '个人待办', en: 'personal todo' }
  };

  function headings(lang) {
    if (lang === 'en') {
      return {
        problem: 'Problem',
        audience: 'Audience',
        assumptions: 'Assumptions',
        goals: 'Goals',
        nonGoals: 'Non-goals',
        stories: 'User stories',
        requirements: 'Requirements',
        acceptance: 'Acceptance',
        entities: 'Core objects',
        flows: 'Main flow',
        tech: 'Technical approach (suggestion)',
        risks: 'Risks',
        questions: 'Open questions',
        milestones: 'Milestones',
        handoff: 'Hand-off'
      };
    }
    return {
      problem: '问题',
      audience: '目标用户',
      assumptions: '假设',
      goals: '目标',
      nonGoals: '非目标',
      stories: '用户故事',
      requirements: '功能需求',
      acceptance: '验收标准',
      entities: '核心对象',
      flows: '关键流程',
      tech: '技术方案（建议）',
      risks: '风险',
      questions: '开放问题',
      milestones: '里程碑',
      handoff: '交给编程助手'
    };
  }

  function tt(meta, zh, en) {
    return meta.language === 'en' ? en : zh;
  }

  function clip(text, max) {
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    return t.slice(0, max - 1).trim() + '…';
  }

  function escapeReg(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function atKey(hay, key) {
    var k = String(key).toLowerCase();
    if (BOUNDED[k]) {
      var re = new RegExp('(?:^|[^a-z0-9])' + escapeReg(k) + '(?:[^a-z0-9]|$)', 'i');
      var match = re.exec(hay);
      return match ? match.index : -1;
    }
    return hay.indexOf(k);
  }

  function matchDefs(raw, defs) {
    var hay = raw.toLowerCase();
    var hits = [];
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      var best = null;
      for (var j = 0; j < def.keys.length; j++) {
        var key = def.keys[j];
        var at = atKey(hay, key);
        if (at < 0) continue;
        if (!best || at < best.at || (at === best.at && key.length > best.key.length)) {
          best = { at: at, key: key };
        }
      }
      if (best) hits.push({ def: def, at: best.at, key: best.key });
    }
    hits.sort(function (a, b) {
      return a.at - b.at || b.key.length - a.key.length;
    });
    return hits;
  }

  function dedupe(list) {
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var value = String(list[i] == null ? '' : list[i]).trim();
      if (!value || seen[value]) continue;
      seen[value] = 1;
      out.push(value);
    }
    return out;
  }

  function detectLang(text) {
    var cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
    var latin = (text.match(/[A-Za-z]/g) || []).length;
    if (cjk === 0 && latin === 0) return 'zh';
    if (cjk === 0) return 'en';
    if (latin === 0) return 'zh';
    return cjk * 2 >= latin ? 'zh' : 'en';
  }

  function stripPrefix(text, prefixes) {
    var sorted = prefixes.slice().sort(function (a, b) { return b.length - a.length; });
    var lower = text.toLowerCase();
    for (var i = 0; i < sorted.length; i++) {
      var prefix = sorted[i];
      if (lower.indexOf(prefix.toLowerCase()) === 0) return text.slice(prefix.length).trim();
    }
    return text;
  }

  function stripLead(text) {
    var stripped = stripPrefix(text, EN_LEADS);
    if (stripped === text) stripped = stripPrefix(text, ZH_LEADS);
    stripped = stripped.replace(/^(?:可以|用来|用于)/, '').trim();
    if (stripped.indexOf('能') === 0 && stripped.indexOf('能够') !== 0 && stripped.indexOf('能力') !== 0) {
      stripped = stripped.slice(1).trim();
    }
    return stripped;
  }

  function stripTrailingKind(text) {
    var next = text
      .replace(/(?:的(?:小)?(?:工具|应用|产品|网站|网页|服务))$/i, '')
      .replace(/\s+(?:app|application|tool|service)$/i, '')
      .trim();
    return next.length >= 2 ? next : text;
  }

  function explicitName(raw) {
    var match = raw.match(/(?:叫做|名为|起名|名叫|叫|named|called)\s*[「“"'‘]([^」”"'’]{1,40})[」”"'’]/i);
    return match ? match[1].trim() : '';
  }

  function splitPieces(raw) {
    var parts = [];
    var buf = '';
    for (var i = 0; i < raw.length; i++) {
      var ch = raw.charAt(i);
      if (ch === '\n' || ch === '\r') {
        if (buf.trim()) parts.push(buf.trim());
        buf = '';
        continue;
      }
      buf += ch;
      var boundary = '。！？!?；;'.indexOf(ch) !== -1 || (ch === '.' && (i + 1 === raw.length || /\s/.test(raw.charAt(i + 1))));
      if (boundary) {
        if (buf.trim()) parts.push(buf.trim());
        buf = '';
      }
    }
    if (buf.trim()) parts.push(buf.trim());
    return parts;
  }

  function inferName(stripped, explicit, lang) {
    if (explicit) return clip(explicit, 48);
    var source = stripped || '';
    var sentence = (splitPieces(source)[0] || source).replace(/[.。！？!?；;]+$/g, '').trim();
    var clause = (sentence.split(/[，,、]/)[0] || '').trim();
    var name = stripTrailingKind(clause);
    if (name.length < 2) name = source.trim();
    if (name.length < 2) return lang === 'en' ? 'Untitled idea' : '未命名想法';
    return clip(name, 60);
  }

  function clausesOf(raw) {
    var primary = splitPieces(raw);
    var parts = [];
    for (var i = 0; i < primary.length; i++) {
      var part = primary[i].replace(/[.。！？!?；;]+$/g, '').trim();
      if (!part) continue;
      if (part.length > 36 && /[，,、]/.test(part)) {
        var bits = part.split(/[，,、]/);
        for (var j = 0; j < bits.length; j++) parts.push(bits[j]);
      } else {
        parts.push(part);
      }
    }
    var out = [];
    for (var k = 0; k < parts.length; k++) {
      var clause = parts[k].trim();
      if (clause.length < 2) continue;
      if (/^(一个|一款|app|工具)$/i.test(clause)) continue;
      out.push(clause);
      if (out.length === 8) break;
    }
    return out;
  }

  function requirement(priority, title, detail) {
    return { priority: priority, title: title, detail: detail };
  }

  function story(title, as, want, soThat, acceptance) {
    return { title: title, as: as, want: want, soThat: soThat, acceptance: acceptance };
  }

  function entity(name, note, fields) {
    return { name: name, note: note, fields: fields };
  }

  function risk(title, detail) {
    return { title: title, detail: detail };
  }

  var AUDIENCES = [
    { id: 'indie', keys: ['独立开发者', 'indie hacker', 'indie hackers', 'indie'], label: { zh: '独立开发者', en: 'indie hacker' } },
    { id: 'developer', keys: ['开发者', '程序员', '工程师', 'developer', 'developers', 'engineer', 'engineers'], label: { zh: '开发者', en: 'developer' } },
    { id: 'designer', keys: ['设计师', 'designer', 'designers'], label: { zh: '设计师', en: 'designer' } },
    { id: 'student', keys: ['学生', 'student', 'students'], label: { zh: '学生', en: 'student' } },
    { id: 'pm', keys: ['产品经理', 'product manager'], label: { zh: '产品经理', en: 'product manager' } },
    { id: 'founder', keys: ['创始人', 'founder', 'founders'], label: { zh: '创始人', en: 'founder' } },
    { id: 'team', keys: ['团队', 'teammate', 'teammates', 'team'], label: { zh: '小团队里的人', en: 'teammate' } },
    { id: 'roommate', keys: ['室友', 'roommate', 'roommates'], label: { zh: '室友', en: 'roommate' } }
  ];

  var PLATFORMS = [
    { id: 'cli', keys: ['命令行', '终端', 'cli'], label: { zh: '命令行', en: 'CLI' } },
    { id: 'extension', keys: ['浏览器插件', '插件', 'extension'], label: { zh: '浏览器插件', en: 'browser extension' } },
    { id: 'mobile', keys: ['手机', '移动端', 'ios', 'android'], label: { zh: '手机', en: 'mobile' } },
    { id: 'web', keys: ['网页', '网站', '浏览器', 'website', 'web'], label: { zh: '网页', en: 'web' } }
  ];

  var CONSTRAINTS = [
    { id: 'local', keys: ['local-first', '离线', '本地优先', 'this device', 'on this device', '只存在这台'] },
    { id: 'noAuth', keys: ['不要登录', '无需登录', '不用登录', '没有账号', '无账号', 'no accounts', 'no account', 'without accounts', 'without login'] },
    { id: 'owned', keys: ['自己的站', '我自己的', '只监控我', 'sites i own', 'sites you own'] },
    { id: 'oss', keys: ['开源', 'open source', 'open-source'] },
    { id: 'privacy', keys: ['隐私', 'privacy', '不上传'] }
  ];

  var CAPABILITIES = [
    {
      id: 'summarize',
      keys: ['总结', '摘要', '概括', 'summarize', 'summarise', 'summary', 'summar', 'tl;dr'],
      label: { zh: '总结', en: 'summary' },
      realize: function (meta) {
        return {
          goal: tt(meta, '把一段较长的输入收成可核对的短结论。', 'Turn a long input into a short conclusion that can be checked.'),
          requirement: requirement('P0',
            tt(meta, '摘要必须带回原句', 'The summary cites the source text'),
            tt(meta, '输出短结论和要点。每条要点带一句来自输入的原话。输入里没有的内容写成「未提及」，不要补全。',
              'Return a short conclusion and bullets. Each bullet includes a sentence from the input. Anything the input did not say is marked “not mentioned”, not filled in.')),
          story: story(
            tt(meta, '先看短的，再决定要不要看长的', 'Read the short version first'),
            meta.actor,
            tt(meta, '得到一份带回原句的摘要', 'a summary that quotes the source'),
            tt(meta, '不用通读全文也能决定下一步', 'I can decide the next step without reading everything'),
            [
              tt(meta, 'Given 一段不空的原文', 'Given a non-empty source text'),
              tt(meta, 'When 我要求总结', 'When I ask for a summary'),
              tt(meta, 'Then 每条要点都能指回原句，没写到的项显示「未提及」', 'Then each bullet points at a source sentence, and missing items say “not mentioned”')
            ]),
          risk: risk(tt(meta, '编造结论', 'Invented conclusions'),
            tt(meta, '模型或模板很容易写成「已经完成」。没有原句的判断不要输出。',
              'A template will happily write “done”. Do not emit a claim that has no source sentence.')),
          entity: entity('Summary', tt(meta, '一次摘要。', 'One summary.'), ['conclusion', 'points', 'sources'])
        };
      }
    },
    {
      id: 'notify',
      keys: ['提醒', '通知', '邮件', '邮箱', 'email', 'e-mail', 'alert', 'alerts', 'notify', 'notif', '短信', 'sms'],
      label: { zh: '提醒', en: 'alerts' },
      realize: function (meta) {
        var mail = /邮件|邮箱|email|e-mail/.test(meta.raw.toLowerCase());
        return {
          goal: tt(meta, mail ? '该提醒的时候发一封邮件，并且不重复发。' : '提醒出现在看得见的地方，并且不重复。',
            mail ? 'Send one email when the condition is met, and do not send it twice.' : 'Show the alert somewhere visible, and do not repeat it.'),
          requirement: requirement('P0',
            tt(meta, mail ? '用邮件提醒，并去重' : '留下一次可核对的提醒', mail ? 'Email the alert, once' : 'Record one checkable alert'),
            tt(meta,
              mail ? '只在条件成立且同一件事还没提醒过时发信。信里写明对象、原因和时间。发送失败留在本地可见，不能显示成已发送。' : '原话要提醒，但没写渠道。第一版把提醒记在产品里让人看见。不要擅自接短信或邮件。同一状态不要重复刷。',
              mail ? 'Send only when the condition is true and this event was not already sent. Include the subject, the reason, and the time. A failed send stays visible locally and is not shown as sent.' : 'The idea asks for an alert but not a channel. v1 records it in the product. Do not add SMS or email on your own. Do not repeat the same state.')),
          story: story(
            tt(meta, '只在该响的时候响', 'Alert only when it should'),
            meta.actor,
            tt(meta, mail ? '收到一封写得清原因的邮件' : '看到一条没有重复的提醒', mail ? 'one email that states the reason' : 'one alert that does not repeat'),
            tt(meta, '不用自己盯着', 'I do not have to keep watch'),
            [
              tt(meta, 'Given 提醒条件成立，且这件事还没发过', 'Given the condition is true and this event was not sent'),
              tt(meta, 'When 检查运行', 'When the check runs'),
              tt(meta, 'Then 产生一次提醒；同样的状态再次发生时不再发', 'Then one alert is produced, and the same state does not send another')
            ]),
          risk: risk(tt(meta, '提醒太吵', 'Alert fatigue'),
            tt(meta, '每次检查都发一封，几天后就会被静音。用去重键，而不是用勇气。',
              'Sending on every check gets muted within a week. Use a dedupe key.')),
          entity: entity('Alert', tt(meta, '一次提醒，用来去重。', 'One alert, kept so it is not sent twice.'), ['dedupeKey', 'reason', 'createdAt', 'deliveredAt', 'error'])
        };
      }
    },
    {
      id: 'monitor',
      keys: ['监控', '监测', 'uptime', 'monitor'],
      label: { zh: '监控', en: 'monitoring' },
      realize: function (meta) {
        return {
          goal: tt(meta, '对一个说得清的目标，记录正常或不正常以及原因。', 'For one named target, record ok or not ok, and why.'),
          requirement: requirement('P0',
            tt(meta, '先定义什么叫不正常', 'Define what not-ok means'),
            tt(meta, '原话提到了监控，但场景包没有接住它。第一版只允许一个目标，并写明怎样算失败。不要先做仪表盘。',
              'The idea says “monitor” but it is not a site monitor. v1 allows one target and states what failure means. Do not start with a dashboard.')),
          story: null,
          risk: risk(tt(meta, '监控没有判定', 'A monitor with no definition'),
            tt(meta, '没有「怎样算坏了」，监控只是一个会变红的数字。', 'Without a definition of broken, a monitor is a number that turns red.')),
          questions: [tt(meta, '怎样算不正常？请写一条可以判定真假的规则。', 'What counts as not ok? Write one rule that is true or false.')],
          entity: entity('Check', tt(meta, '一次检查结果。', 'One check result.'), ['target', 'ok', 'reason', 'checkedAt'])
        };
      }
    },
    {
      id: 'search',
      keys: ['搜索', '检索', '查找', 'search'],
      label: { zh: '搜索', en: 'search' },
      realize: function (meta) {
        return {
          goal: tt(meta, '在已有的条目里按标题找到，或明确说没有。', 'Find an existing item by title, or say that it is not there.'),
          requirement: requirement('P0',
            tt(meta, '按标题做包含匹配', 'Match on the title'),
            tt(meta, '对已经存在的条目标题做不区分大小写的包含匹配。没有结果时说明没有，不要推荐无关内容，也不要先做语义搜索。',
              'Case-insensitive substring match on titles that already exist. Zero results say so. Do not recommend unrelated items, and do not start with semantic search.')),
          story: story(tt(meta, '找到或确定没有', 'Find it or know it is absent'), meta.actor,
            tt(meta, '用一个词滤出已有条目', 'to filter existing items with one word'),
            tt(meta, '不用逐条翻', 'I do not scan the whole list'),
            [tt(meta, 'Given 列表里有和没有这个词的条目', 'Given items that contain the word and items that do not'),
              tt(meta, 'When 我输入这个词', 'When I type the word'),
              tt(meta, 'Then 只留下包含它的标题；一个都没有时显示空状态', 'Then only matching titles remain, and none shows an empty state')]),
          risk: null,
          entity: null
        };
      }
    },
    {
      id: 'crud',
      keys: ['待办', 'todos', 'todo', '任务清单', 'checklist', '笔记', 'notes', 'note', '收藏', '清单', 'tasks', 'task', '记录'],
      label: { zh: '记录', en: 'records' },
      realize: function (meta) {
        return {
          goal: tt(meta, '能记下一条非空的东西，之后还能看到它。', 'Capture one non-empty item and see it again later.'),
          requirement: requirement('P0',
            tt(meta, '新增、查看、改状态', 'Add, list, and change status'),
            tt(meta, '标题不能为空。列表能分出未完成和已完成。原话没要删除，就先做撤销，不要再加一套归档或标签。',
              'The title cannot be blank. The list shows open and done. The idea did not ask for delete, tags, or an archive, so do not add them.')),
          story: story(tt(meta, '记一条，以后还在', 'Capture it and find it later'), meta.actor,
            tt(meta, '记下一条非空条目并改变它的状态', 'to save a non-empty item and change its status'),
            tt(meta, '不用再靠聊天记录记事', 'I do not keep it in a chat scrollback'),
            [tt(meta, 'Given 一个空白的标题', 'Given a blank title'),
              tt(meta, 'When 我尝试保存', 'When I try to save'),
              tt(meta, 'Then 不产生条目，并说明缺标题', 'Then no item is created, and the missing title is explained')]),
          risk: risk(tt(meta, '存了但找不到', 'Saved and then lost'),
            tt(meta, '保存失败时不要提示成功。', 'Do not confirm a save that failed.')),
          entity: entity(tt(meta, '条目', 'Item'), tt(meta, '一条记录。', 'One record.'), ['id', 'title', 'status', 'createdAt'])
        };
      }
    },
    {
      id: 'export',
      keys: ['导出', 'export', '下载'],
      label: { zh: '导出', en: 'export' },
      realize: function (meta) {
        return {
          goal: tt(meta, '能把结果带走，且不影响原数据。', 'Take a copy out without damaging the original.'),
          requirement: requirement('P0',
            tt(meta, '导出一份副本', 'Export a copy'),
            tt(meta, '导出为 Markdown。导出失败不要清空原数据。', 'Export Markdown. A failed export must not clear the original.')),
          story: null,
          risk: null,
          entity: null
        };
      }
    },
    {
      id: 'collab',
      keys: ['协作', '分享', '多人', '同步', 'shared', 'share', 'collab'],
      label: { zh: '协作', en: 'sharing' },
      realize: function (meta) {
        var noAuth = meta.constraints.indexOf('noAuth') !== -1;
        return {
          goal: tt(meta, '另一个人能看到同一份结果。', 'Another person can see the same result.'),
          requirement: requirement('P0',
            tt(meta, noAuth ? '用共享链接，不做账号' : '让另一个人看到同一份', noAuth ? 'Share a link, no accounts' : 'Let a second person see the same thing'),
            tt(meta, noAuth
              ? '原话既要协作又不要登录。第一版用一个没有身份的链接分享只读或可编辑结果，不要加注册。'
              : '第一版只保证第二个人能打开同一份结果。不要做实时光标、权限组和评论线程。原话没写登录就不要加登录。',
              noAuth
                ? 'The idea wants sharing and no accounts. v1 is a link with no identity. Do not add sign-up.'
                : 'v1 only makes the same result openable by a second person. No live cursors, roles, or comment threads. Do not add login unless the idea asked.')),
          story: story(tt(meta, '第二个人也能看见', 'A second person can see it'), meta.actor,
            tt(meta, '把同一份结果交给另一个人', 'to hand the same result to someone else'),
            tt(meta, '不用再复制一遍到聊天里', 'I do not paste it into chat again'),
            [tt(meta, 'Given 一份已经产生的结果', 'Given a result that exists'),
              tt(meta, 'When 另一个人打开共享链接', 'When the other person opens the share link'),
              tt(meta, 'Then 看到的内容与分享时一致', 'Then they see what was shared')]),
          risk: risk(tt(meta, '链接就是权限', 'The link is the permission'),
            tt(meta, '没有账号时，拿到链接的人都能看。界面上要说清楚。', 'Without accounts, anyone with the link can read it. Say that in the UI.')),
          questions: [tt(meta, '对方是只读，还是也能改？没写清之前按只读做。', 'Can the other person edit, or only read? Until that is written down, ship read-only.')],
          entity: null
        };
      }
    },
    {
      id: 'schedule',
      keys: ['日历', '日程', '定时', '每天', '每周', 'cron', 'schedule', 'daily', 'weekly'],
      label: { zh: '时间', en: 'schedule' },
      realize: function (meta) {
        return {
          goal: tt(meta, '按原话里的时间规则留下一条记录。', 'Leave a record on the time rule the idea already stated.'),
          requirement: requirement('P0',
            tt(meta, '时间规则写死', 'Hard-code the time rule'),
            tt(meta, '用原话里的那个频率，写成一个常量，界面能看到。不要做通用日历或 cron 配置页。',
              'Use the frequency from the idea, as a constant the UI shows. Do not build a calendar or a cron editor.')),
          story: null,
          risk: null,
          entity: null
        };
      }
    },
    {
      id: 'pay',
      keys: ['支付', '付款', '订阅', '付费', '收费', 'payment', 'stripe', 'subscription', 'pricing'],
      label: { zh: '付费', en: 'payments' },
      realize: function (meta) {
        return {
          goal: null,
          requirement: requirement('P1',
            tt(meta, '先不要接支付', 'Do not add payments yet'),
            tt(meta, '原话提到了钱。第一版把不付钱的主路径做通。价格、谁付款、失败退款都还没写，现在接支付只会把范围撑破。',
              'The idea mentions money. v1 ships the path that does not charge. Price, payer, and refunds are unwritten, so a payment integration is scope, not progress.')),
          story: null,
          risk: risk(tt(meta, '还没人用就先收款', 'Charging before anyone uses it'),
            tt(meta, '支付会牵出账号、对账和客服。主路径不通时这些都是空的。', 'Payments drag in accounts, reconciliation, and support before the path even works.')),
          questions: [tt(meta, '免费路径做完之前，支付是否可以不做？', 'Can payments wait until the free path works?')]
        };
      }
    },
    {
      id: 'chat',
      keys: ['聊天', '对话', 'chat', '消息'],
      label: { zh: '对话', en: 'chat' },
      realize: function (meta) {
        var sole = meta.caps.length === 1;
        if (!sole) {
          return {
            goal: null,
            requirement: requirement('P1',
              tt(meta, '先不要做聊天框', 'No chat box yet'),
              tt(meta, '原话里有对话，但还有别的主路径。第一版不做开放式聊天。如果聊天就是产品，请把其他功能从原话里拿掉再生成一次。',
                'The idea mentions chat and also something else. v1 does not add an open chat. If chat is the product, remove the other asks and generate again.')),
            story: null,
            risk: null,
            questions: [tt(meta, '聊天是产品本身，还是旁边的一个框？', 'Is chat the product, or a box beside it?')]
          };
        }
        return {
          goal: tt(meta, '能发出一条消息，刷新后还在。', 'Send one message and see it after reload.'),
          requirement: requirement('P0',
            tt(meta, '一个线程里的消息', 'Messages in one thread'),
            tt(meta, '只做一个线程。消息有文本和时间。空消息不发送。不要做群、已读回执和表情回应。',
              'One thread. A message has text and a time. Empty messages do not send. No groups, read receipts, or reactions.')),
          story: story(tt(meta, '发出去还能看见', 'Send it and still see it'), meta.actor,
            tt(meta, '发送一条非空消息', 'to send one non-empty message'),
            tt(meta, '确认它留下来了', 'I can confirm it stayed'),
            [tt(meta, 'Given 一个空输入', 'Given an empty input'),
              tt(meta, 'When 我发送', 'When I send'),
              tt(meta, 'Then 不产生消息', 'Then no message is created')]),
          risk: null,
          entity: entity('Message', tt(meta, '一条消息。', 'One message.'), ['id', 'text', 'createdAt'])
        };
      }
    },
    {
      id: 'ai',
      keys: ['人工智能', '大模型', 'llm', 'gpt', 'grok', 'ai'],
      label: { zh: '模型', en: 'model' },
      realize: function (meta) {
        return {
          goal: tt(meta, '就算用模型，也要能退回，并且指回来源。', 'If a model is used, it has a fallback and cites its source.'),
          requirement: requirement('P0',
            tt(meta, '模型不是唯一路径', 'The model is not the only path'),
            tt(meta, '模型只能吃已经拿到的文本，输出要能指回那些文本。调用失败就说明失败并退回无模型结果。没有原文的开放聊天不做。',
              'A model may only see text you already fetched. Output has to point back at that text. On failure, say so and fall back. No open chat over empty context.')),
          story: null,
          risk: risk(tt(meta, '把猜测写成事实', 'A guess written as a fact'),
            tt(meta, '没有引用的句子不要出现在结果里。', 'A sentence with no citation does not belong in the result.')),
          entity: null
        };
      }
    },
    {
      id: 'github',
      keys: ['github', 'pull request', '合并请求', 'commit', 'commits'],
      label: { zh: 'GitHub', en: 'GitHub' },
      realize: function (meta) {
        return {
          goal: tt(meta, '只读地拿到需要的 GitHub 数据。', 'Read the GitHub data this needs, and nothing more.'),
          requirement: requirement('P0',
            tt(meta, '只读访问 GitHub', 'Read-only GitHub access'),
            tt(meta, '用只读权限读取。401、403、404 和速率限制都要停并说明原因。令牌放环境变量，不放命令行参数。默认不写回 GitHub。',
              'Read with read-only scope. Stop on 401, 403, 404, and rate limits, and say why. The token comes from the environment, not from argv. Do not write back to GitHub by default.')),
          story: null,
          risk: risk(tt(meta, '令牌进了 shell 历史', 'A token in shell history'),
            tt(meta, '不要把令牌设计成命令行参数。', 'Do not take the token as a command-line argument.')),
          entity: entity('Repository', tt(meta, '只读到的仓库信息。', 'Repository data that was read.'), ['owner', 'name', 'url'])
        };
      }
    },
    {
      id: 'review',
      keys: ['评审', 'code review', 'review'],
      label: { zh: '评审', en: 'review' },
      realize: function (meta) {
        return {
          goal: tt(meta, '结论和依据分开。', 'Keep the conclusion separate from its evidence.'),
          requirement: requirement('P0',
            tt(meta, '没有依据就不要下判断', 'No judgement without evidence'),
            tt(meta, '每条结论旁边有路径、原句或明确的「未提及」。不要输出「看起来没问题」。',
              'Each conclusion sits next to a path, a quote, or an explicit “not mentioned”. Do not write “looks fine”.')),
          story: null,
          risk: null,
          entity: null
        };
      }
    },
    {
      id: 'auth',
      keys: ['登录', '注册', '账号', 'sign in', 'signin', 'login', 'auth'],
      label: { zh: '账号', en: 'accounts' },
      realize: function (meta) {
        var sole = meta.caps.length === 1;
        return {
          goal: null,
          requirement: requirement(sole ? 'P0' : 'P1',
            tt(meta, sole ? '一个最小的会话' : '登录不要挡住主路径', sole ? 'A minimal session' : 'Login stays off the main path'),
            tt(meta, sole
              ? '如果产品就是账号：能创建会话、能退出、错误密码不建立会话。不要同时做资料页和第三方登录。'
              : '原话提到了账号，但主路径不是账号。先做不登录也能演示的路径。登录不要变成第一张屏幕。',
              sole
                ? 'If the product is the account: create a session, end it, and do not create one on a bad password. No profile pages and no third-party login yet.'
                : 'The idea mentions accounts, but they are not the main path. Demo the path with no login. Login is not the first screen.')),
          story: null,
          risk: null,
          questions: [tt(meta, '没有登录时，主路径是否仍然成立？', 'Does the main path still work without login?')]
        };
      }
    }
  ];

  function detectDomain(raw, capIds) {
    var hay = raw.toLowerCase();
    var hasPR = /\bpull requests?\b|\bprs?\b|合并请求/i.test(raw) || /(^|[^A-Za-z])PR(?=[^A-Za-z]|$)/.test(raw);
    var wantsSummary = capIds.summarize || capIds.review || /总结|摘要|评审/.test(raw);
    if (hasPR && wantsSummary) return 'github-pr';
    var site = /网站|站点|域名|site|website|domain|https?:/.test(hay);
    var ssl = /ssl|证书|certificate/.test(hay);
    var uptime = /uptime|可用性|宕机|挂了/.test(hay);
    var expiry = /到期|expiry|expires/.test(hay);
    if (ssl || uptime || (expiry && site) || (capIds.monitor && site)) return 'monitor';
    if (/待办|\btodos?\b|to-do|任务清单|checklist/.test(hay)) return 'todo';
    return null;
  }

  function defaultAudience(domain, lang) {
    if (domain === 'github-pr') {
      return { id: 'developer', label: lang === 'en' ? 'a developer reviewing a PR' : '需要评审 PR 的开发者', inferred: true };
    }
    if (domain === 'monitor') {
      return { id: 'owner', label: lang === 'en' ? 'a person who operates their own sites' : '管理自己站点的人', inferred: true };
    }
    if (domain === 'todo') {
      return { id: 'self', label: lang === 'en' ? 'a person keeping their own list' : '给自己记事情的人', inferred: true };
    }
    return { id: 'someone', label: lang === 'en' ? 'unspecified user' : '还没写明的使用者', inferred: true };
  }

  function analyze(raw, language, truncated) {
    var named = explicitName(raw);
    var stripped = stripLead(raw);
    var capHits = matchDefs(raw, CAPABILITIES);
    var caps = [];
    var seenCap = {};
    for (var i = 0; i < capHits.length; i++) {
      var cap = capHits[i].def;
      if (seenCap[cap.id]) continue;
      seenCap[cap.id] = 1;
      caps.push(cap);
    }
    var constraintHits = matchDefs(raw, CONSTRAINTS);
    var constraints = [];
    var seenCons = {};
    for (var c = 0; c < constraintHits.length; c++) {
      var cid = constraintHits[c].def.id;
      if (seenCons[cid]) continue;
      seenCons[cid] = 1;
      constraints.push(cid);
    }
    if (constraints.indexOf('noAuth') !== -1) {
      caps = caps.filter(function (cap) { return cap.id !== 'auth'; });
    }
    var capIds = {};
    for (var k = 0; k < caps.length; k++) capIds[caps[k].id] = 1;
    var domain = detectDomain(raw, capIds);
    var audienceHits = matchDefs(raw, AUDIENCES);
    var audience = [];
    var seenAud = {};
    for (var a = 0; a < audienceHits.length && audience.length < 3; a++) {
      var aud = audienceHits[a].def;
      if (seenAud[aud.id]) continue;
      seenAud[aud.id] = 1;
      audience.push({
        id: aud.id,
        label: language === 'en' ? aud.label.en : aud.label.zh,
        inferred: false
      });
    }
    if (!audience.length) audience = [defaultAudience(domain, language)];
    var platformHits = matchDefs(raw, PLATFORMS);
    var platforms = [];
    var seenPlat = {};
    for (var p = 0; p < platformHits.length; p++) {
      var plat = platformHits[p].def;
      if (seenPlat[plat.id]) continue;
      seenPlat[plat.id] = 1;
      platforms.push({
        id: plat.id,
        label: language === 'en' ? plat.label.en : plat.label.zh,
        inferred: false
      });
    }
    var meta = {
      raw: raw,
      language: language,
      truncated: !!truncated,
      explicitName: named,
      stripped: stripped,
      name: inferName(stripped, named, language),
      domain: domain,
      caps: caps,
      constraints: constraints,
      clauses: clausesOf(raw),
      audience: audience,
      platforms: platforms
    };
    meta.actor = audience[0].label;
    meta.score = scoreOf(meta);
    meta.confidence = meta.score >= 5 ? 'high' : meta.score >= 2 ? 'medium' : 'low';
    return meta;
  }

  function scoreOf(meta) {
    var score = 0;
    if (meta.raw.length >= 12) score += 1;
    if (meta.explicitName) score += 1;
    if (meta.domain) score += 2;
    if (meta.caps.length >= 1) score += 1;
    if (meta.caps.length >= 2) score += 1;
    if (meta.audience.some(function (a) { return !a.inferred; })) score += 1;
    if (meta.constraints.length) score += 1;
    var rich = meta.clauses.filter(function (c) { return c.length >= 8; }).length;
    if (rich >= 2) score += 1;
    return score;
  }

  function blankBuilt() {
    return {
      mergeCaps: true,
      covers: [],
      oneLiner: '',
      problem: '',
      assumptions: [],
      goals: [],
      nonGoals: [],
      stories: [],
      requirements: [],
      entities: [],
      flows: [],
      tech: [],
      risks: [],
      questions: [],
      milestones: [],
      platforms: []
    };
  }

  function buildGithub(meta) {
    var built = blankBuilt();
    built.covers = ['summarize', 'github', 'review', 'ai'];
    built.platforms = meta.platforms.length ? meta.platforms : [{ id: 'cli', label: tt(meta, '命令行', 'CLI'), inferred: true }];
    built.oneLiner = tt(meta,
      '在打开逐行 diff 之前，给一份能指回 PR 原文的摘要。',
      'A summary you can check against the PR, before you open the line-by-line diff.');
    built.problem = tt(meta,
      '评审一个 PR 时，时间耗在判断它想改什么、影响哪里、有没有不该碰的路径。这个工具只做这一件事，不替你合并，也不跟仓库聊天。',
      'Review time goes into what the PR is trying to change, what it touches, and whether it walks into paths it should not. This tool does that and nothing else. It does not merge, and it does not chat with the repo.');
    built.assumptions = [
      tt(meta, '第一个使用者是自己评审 PR 的人，不是多租户的网站。', 'The first user reviews their own PRs. This is not a multi-tenant site.'),
      tt(meta, '不保存历史摘要。一次运行，一份输出。', 'Summaries are not stored. One run, one output.')
    ];
    built.goals = [
      tt(meta, '输入一个 GitHub PR，得到固定结构的摘要。', 'Turn one GitHub PR into a summary with a fixed shape.'),
      tt(meta, '每条改动都能指回文件路径或 PR 原文。', 'Every change points at a file path or a sentence from the PR.'),
      tt(meta, '拿不到、没权限或被截断时，明确写出来。', 'If it cannot be fetched, is forbidden, or is truncated, say that.')
    ];
    built.nonGoals = [
      tt(meta, '不合并、不批准、不替你发评论。', 'No merging, no approving, no comments posted for you.'),
      tt(meta, '不把整个仓库收成聊天机器人。', 'The repository is not a chatbot.'),
      tt(meta, '不默认把 diff 发到第三方模型。', 'Diffs are not sent to a third-party model by default.'),
      tt(meta, '第一版不支持 GitHub Enterprise。', 'GitHub Enterprise is out of v1.')
    ];
    built.stories = [
      story(tt(meta, '评审前看懂这个 PR', 'Understand the PR before reviewing it'),
        meta.actor,
        tt(meta, '粘贴链接就看到目的、改动和风险', 'to paste a link and see the purpose, the changes, and the risks'),
        tt(meta, '决定要不要花时间逐行看', 'I can decide whether the line-by-line review is worth it'),
        [
          tt(meta, 'Given 一个我能访问的 PR 链接，或 owner/repo#编号', 'Given a PR URL I can access, or owner/repo#number'),
          tt(meta, 'When 我要求总结', 'When I ask for a summary'),
          tt(meta, 'Then 结果包含目的、用户能感知的变化、按目录聚合的文件、测试情况、风险、建议先看的路径', 'Then the result has the purpose, the user-visible change, files grouped by directory, tests, risks, and paths to read first'),
          tt(meta, 'And 每条主要改动至少有一个文件路径，或一段来自 PR 描述的原句', 'And each main change has a file path or a sentence from the PR body'),
          tt(meta, 'And 描述里没写的测试显示「未提及」，而不是「测试已通过」', 'And tests the description never mentioned say “not mentioned”, not “tests passed”')
        ]),
      story(tt(meta, '失败时不要编一份摘要', 'Do not invent a summary when the fetch fails'),
        meta.actor,
        tt(meta, '在没权限或 PR 不存在时立刻看到原因', 'to see why a private or missing PR stopped'),
        tt(meta, '去修权限，而不是相信一份假改动列表', 'I fix access instead of trusting a fake changelog'),
        [
          tt(meta, 'Given 令牌无效、仓库未授权，或编号不存在', 'Given an invalid token, a repo that was not authorized, or a missing number'),
          tt(meta, 'When 我要求总结', 'When I ask for a summary'),
          tt(meta, 'Then 停在 401、403 或 404，并写下一步', 'Then it stops on 401, 403, or 404 and says what to do next'),
          tt(meta, 'And 不出现伪造的文件列表', 'And it does not invent a file list')
        ])
    ];
    built.requirements = [
      requirement('P0', tt(meta, '接受两种 PR 写法', 'Accept two PR forms'),
        tt(meta, '接受 https://github.com/{owner}/{repo}/pull/{n} 和 owner/repo#n。其他格式说明该怎么改，不要猜一个仓库。',
          'Accept https://github.com/{owner}/{repo}/pull/{n} and owner/repo#n. Any other form gets instructions, not a guessed repository.')),
      requirement('P0', tt(meta, '只读拉取，并声明截断', 'Read-only fetch, with truncation marked'),
        tt(meta, '拉取标题、描述、作者、base、head、提交说明和变更文件。diff 有上限。超过就只保留文件级信息，并写上「diff 已截断」。',
          'Fetch title, body, author, base, head, commit messages, and files. The diff has a cap. Past the cap, keep file-level information and write “diff truncated”.')),
      requirement('P0', tt(meta, '无模型基线', 'A baseline that does not need a model'),
        tt(meta, '按目录聚合文件；从 PR 描述摘录原句；路径命中 migration、auth、payment、lock、.github/workflows、.env 时列为评审焦点。没有依据的句子不要输出。',
          'Group files by directory, quote the PR body, and flag paths under migration, auth, payment, lockfiles, .github/workflows, and .env. Do not emit a sentence that has no source.')),
      requirement('P0', tt(meta, '模型默认关闭', 'The model stays off'),
        tt(meta, '默认不调用模型。以后如果打开，输入只能是已经取到的文本，失败时退回基线，不能只剩模型一条路。',
          'Do not call a model by default. If one is added later, it may only see text already fetched, and failure falls back to the baseline.')),
      requirement('P0', tt(meta, '令牌只读，且不进参数', 'Read-only token, not an argument'),
        tt(meta, '令牌来自环境变量。公开 PR 可以不带令牌。遇到速率限制就停并说明。代码路径上没有合并、批准或发表评论。',
          'The token comes from the environment. Public PRs may work without one. Stop and explain rate limits. There is no merge, approve, or comment call.'))
    ];
    built.entities = [
      entity('PullRequest', tt(meta, '这次读到的 PR。', 'The PR that was fetched.'), ['url', 'number', 'title', 'body', 'author', 'base', 'head']),
      entity('FileChange', tt(meta, '一个变更文件。', 'One changed file.'), ['path', 'status', 'additions', 'deletions']),
      entity('Summary', tt(meta, '给评审者看的固定结构。', 'The fixed shape shown to the reviewer.'), ['purpose', 'changes', 'tests', 'risks', 'focus', 'sources', 'truncated'])
    ];
    built.flows = [
      tt(meta, '解析输入。解析失败就停。', 'Parse the input. Stop if it does not parse.'),
      tt(meta, '只读拉取。401、403、404 或速率限制就停。', 'Fetch read-only. Stop on 401, 403, 404, or a rate limit.'),
      tt(meta, '按预算截断 diff，并记下截断。', 'Truncate the diff to the budget and record that.'),
      tt(meta, '跑无模型基线，得到固定结构。', 'Run the no-model baseline and fill the fixed shape.'),
      tt(meta, '把摘要留在终端里可复制。不写回 GitHub。', 'Leave the summary in the terminal, copyable. Do not write it back.')
    ];
    built.tech = [
      tt(meta, '第一版做成命令行。网页可以以后再加，不是 P0。', 'v1 is a CLI. A web page can wait. It is not P0.'),
      tt(meta, 'GitHub REST 的只读接口够用，不必上 GraphQL。', 'Read-only GitHub REST is enough. GraphQL is not required.'),
      tt(meta, '摘要的第一实现是规则：稳定、可测试、不把 diff 送出去。', 'The first summary is rules: stable, testable, and it does not ship the diff anywhere.'),
      tt(meta, '不建数据库。', 'No database.')
    ];
    built.risks = [
      risk(tt(meta, '把「没写」写成「测过了」', '“Not mentioned” rewritten as “tested”'),
        tt(meta, '用「未提及」堵住这件事。', 'The words “not mentioned” are the fix.')),
      risk(tt(meta, 'diff 里有密钥', 'Secrets in the diff'),
        tt(meta, '疑似密钥的行不要回显，只报路径。', 'Do not echo a line that looks like a secret. Report the path.')),
      risk(tt(meta, '截断后看起来像全文', 'A truncated diff that looks complete'),
        tt(meta, '「diff 已截断」必须看得见。', '“Diff truncated” has to be visible.')),
      risk(tt(meta, '私有仓库和速率限制', 'Private repos and rate limits'),
        tt(meta, '失败就停，不要用上一次的内容顶上。', 'Stop. Do not reuse a previous result to cover the hole.'))
    ];
    built.questions = [
      tt(meta, '只做 github.com，还是第一版就要 GitHub Enterprise？现在按只做 github.com。', 'github.com only, or GitHub Enterprise in v1? This spec assumes github.com only.'),
      tt(meta, '摘要语言跟随 PR 描述，还是固定一种语言？', 'Should the summary follow the PR body, or a fixed language?')
    ];
    built.milestones = [
      { id: 'M0', title: tt(meta, '夹具，不联网', 'Fixtures, no network'), detail: tt(meta, '用一份提交在仓库里的 PR 夹具生成摘要。测试锁住结构、路径引用，以及 404 不会产出文件列表。', 'Generate a summary from a PR fixture committed in the repo. Tests lock the shape, the path citations, and that a 404 does not produce a file list.') },
      { id: 'M1', title: tt(meta, '一个真实的公开 PR', 'One real public PR'), detail: tt(meta, '对一个公开 PR 跑通。令牌走环境变量。', 'Run it on one public PR. The token stays in the environment.') },
      { id: 'M2', title: tt(meta, '模型仍然默认关闭', 'The model stays opt-in'), detail: tt(meta, '只有基线真的不够用时才加模型，而且默认关闭，失败退回基线。', 'Add a model only if the baseline is actually not enough. Default off. Failure falls back.') }
    ];
    return built;
  }

  function monitorFlags(meta) {
    var hay = meta.raw.toLowerCase();
    var flags = {
      ssl: /ssl|证书|certificate/.test(hay),
      domain: /域名|rdap|domain|网站到期/.test(hay),
      uptime: /uptime|可用性|宕机|挂了/.test(hay),
      mail: /邮件|邮箱|email|e-mail/.test(hay)
    };
    if (!flags.ssl && !flags.domain && !flags.uptime) flags.uptime = true;
    return flags;
  }

  function buildMonitor(meta) {
    var flags = monitorFlags(meta);
    var built = blankBuilt();
    built.covers = ['monitor', 'schedule'];
    if (flags.mail) built.covers.push('notify');
    built.platforms = meta.platforms.length ? meta.platforms : [{ id: 'web', label: tt(meta, '网页', 'web'), inferred: true }];
    var kinds = [];
    if (flags.ssl) kinds.push(tt(meta, '证书到期', 'certificate expiry'));
    if (flags.domain) kinds.push(tt(meta, '域名到期', 'domain expiry'));
    if (flags.uptime) kinds.push(tt(meta, '站点不可达', 'the site being unreachable'));
    built.oneLiner = tt(meta,
      '只提醒你有权维护的站点：' + kinds.join('、') + '。',
      'Alerts only for sites you are allowed to operate: ' + kinds.join(', ') + '.');
    built.problem = tt(meta,
      '证书和域名是安静过期的，站点看起来还开着，直到 HTTPS 报错或域名停了。这个工具只看你有权检查的目标，并且把「哪一种到期」说清楚。',
      'Certificates and domains expire quietly. The site still looks up until HTTPS breaks or the name stops resolving. This tool only checks targets you may operate, and it names which expiry it found.');
    built.assumptions = [];
    if (flags.mail) {
      built.assumptions.push(tt(meta, '第一版只有一个收件人，来自环境变量 ALERT_EMAIL。', 'v1 has one recipient, from the ALERT_EMAIL environment variable.'));
      built.assumptions.push(tt(meta, '同一天的多种到期合成一封邮件。', 'Several expiries on the same day share one email.'));
    }
    built.goals = [
      tt(meta, '添加目标时确认你有权检查它。', 'Adding a target requires confirming you may check it.'),
      tt(meta, '按启用的检查项记录真实结果，失败就写原因。', 'Record a real result for each enabled check, or the reason it failed.')
    ];
    if (flags.ssl || flags.domain) {
      built.goals.push(tt(meta, '到期提醒按 30、14、7、1 天各一次，续期后重新计算。', 'Expiry alerts fire once at 30, 14, 7, and 1 days, and reset after renewal.'));
    }
    if (flags.uptime) {
      built.goals.push(tt(meta, '连续失败 2 次才告警，恢复时再发一封，中间不重复。', 'Alert after 2 consecutive failures, once on recovery, and not in between.'));
    }
    built.nonGoals = [
      tt(meta, '不做公开扫描，也不检查你无权碰的主机。', 'No public scanning, and no checks against hosts you do not operate.'),
      tt(meta, '不做 APM、真实用户监控或状态页。', 'No APM, no real-user monitoring, and no status page.'),
      tt(meta, '不自动续费，不改 DNS，也不替你操作注册商。', 'No auto-renewal, no DNS edits, and no registrar session.'),
      tt(meta, '不做短信和电话。', 'No SMS and no phone calls.')
    ];
    var storyBits = [];
    if (flags.ssl) storyBits.push(tt(meta, '证书', 'the certificate'));
    if (flags.domain) storyBits.push(tt(meta, '域名', 'the domain'));
    var kindLabel = storyBits.join(tt(meta, '或', ' or '));
    built.stories = [];
    if (flags.ssl || flags.domain) {
      built.stories.push(story(tt(meta, '到期前收到一封能看懂的信', 'One understandable warning before it expires'),
        meta.actor,
        tt(meta,
          flags.mail ? '在' + kindLabel + '到期之前收到一封写明类型的邮件' : '在' + kindLabel + '到期之前看到一条写明类型的提醒',
          flags.mail ? 'one email before ' + kindLabel + ' expires, naming which one' : 'one visible alert before ' + kindLabel + ' expires, naming which one'),
        tt(meta, '在使用者看到报错之前处理', 'I can act before visitors see the error'),
        [
          tt(meta, 'Given 一个已确认有权检查的目标，并且读到了到期日', 'Given a target I confirmed I may check, and an expiry date that was actually read'),
          tt(meta, 'When 距离到期还剩 30、14、7 或 1 天，且这个阈值还没发过', 'When 30, 14, 7, or 1 days remain and that threshold was not sent'),
          tt(meta, flags.mail ? 'Then 发出提醒，写明站点、哪一种到期、到期日和剩余天数' : 'Then 在产品里写下提醒，写明站点、哪一种到期、到期日和剩余天数',
            flags.mail ? 'Then send one alert naming the site, the kind of expiry, the date, and the days left' : 'Then record an alert naming the site, the kind of expiry, the date, and the days left'),
          tt(meta, 'And 同一个到期日的同一个阈值只发一次，内容里没有响应正文', 'And that threshold is sent once for that expiry date, with no response body')
        ]));
    }
    if (flags.uptime) {
      built.stories.push(story(tt(meta, '挂了才说，而且不反复说', 'Say it is down, and do not keep saying it'),
        meta.actor,
        tt(meta, '在站点连续不可达时收到一次告警，恢复时再收到一次', 'one alert after consecutive failures, and one when it recovers'),
        tt(meta, '不会因为一次抖动就被叫醒', 'a single blip does not page me'),
        [
          tt(meta, 'Given 一个有权检查的站点', 'Given a site I may check'),
          tt(meta, 'When 它连续两次检查不是 2xx', 'When two checks in a row are not 2xx'),
          tt(meta, 'Then 发出一次不可达告警；持续不可达期间不再发', 'Then one down alert is sent, and none while it stays down'),
          tt(meta, 'And 恢复成 2xx 时再发一次', 'And one more is sent when it returns to 2xx')
        ]));
    }
    built.stories.push(story(tt(meta, '不能拿它打内网', 'It cannot be aimed at an internal network'),
        meta.actor,
        tt(meta, '在目标指向内网或云元数据地址时被拒绝', 'a refusal when the target points at a private network or the cloud metadata address'),
        tt(meta, '这个工具不会变成打内网的入口', 'this tool does not become an internal-network client'),
        [
          tt(meta, 'Given 目标是 localhost、私网地址，或重定向到 169.254.169.254', 'Given a target of localhost, a private address, or a redirect to 169.254.169.254'),
          tt(meta, 'When 我添加或执行检查', 'When I add it or the check runs'),
          tt(meta, 'Then 检查被拒绝并说明原因', 'Then the check is refused and the reason is shown'),
          tt(meta, 'And 不会向该地址发出原本要做的业务请求', 'And the original request is not sent to that address')
        ]));
    built.requirements = [
      requirement('P0', tt(meta, '添加时确认所有权', 'Confirm ownership when adding'),
        tt(meta, '记录 URL 或域名，并要求确认「我有权检查」。空值拒绝。localhost、.local、.internal 直接拒绝。',
          'Store a URL or domain and require “I am allowed to check this”. Reject blanks. Reject localhost, .local, and .internal outright.')),
      requirement('P0', tt(meta, '挡住 SSRF', 'Block SSRF'),
        tt(meta, '只允许 http/https 的 80/443。先解析域名，每个地址都必须是公网地址；私网、回环、链路本地（含 169.254.169.254）和保留地址一律拒绝。连接时钉住这个地址。最多 5 次重定向，每一跳都重新检查。响应正文最多读 64KB，并且不放进邮件。',
          'Allow only http/https on ports 80/443. Resolve first. Every address must be globally routable; private, loopback, link-local (including 169.254.169.254), and reserved ranges are refused. Connect to the address you already checked. Follow at most 5 redirects, re-checking each hop. Read at most 64KB, and never put the body in the email.'))
    ];
    if (flags.ssl) {
      built.requirements.push(requirement('P0', tt(meta, '读取证书到期日', 'Read the certificate expiry'),
        tt(meta, '读取 notAfter。握手失败就记录原因，不要填一个假日期。', 'Read notAfter. If the handshake fails, store the reason. Do not invent a date.')));
    }
    if (flags.domain) {
      built.requirements.push(requirement('P0', tt(meta, '读取域名到期日', 'Read the domain expiry'),
        tt(meta, '用 RDAP 读注册到期日。解析不了就写未知，不要写成「还有很久」。每个目标每天最多查一次。', 'Read the registration expiry over RDAP. If it cannot be parsed, store unknown. Do not write “plenty of time”. At most once a day per target.')));
    }
    if (flags.uptime) {
      built.requirements.push(requirement('P0', tt(meta, '连续两次失败才告警', 'Alert on the second consecutive failure'),
        tt(meta, '最终响应是 2xx 才算可达。连续失败 2 次发一次不可达，恢复发一次，持续不可达期间不重复。', 'Reachable means the final response is 2xx. Alert once after 2 consecutive failures, once on recovery, and not while it stays down.')));
    }
    built.requirements.push(requirement('P0', tt(meta, '提醒去重', 'Dedupe alerts'),
      tt(meta, '去重键是「目标 + 类型 + 到期日 + 阈值」。到期日变化后阈值重新计算。', 'The dedupe key is target + kind + expiry date + threshold. A new expiry date resets the thresholds.')));
    if (flags.mail) {
      built.requirements.push(requirement('P0', tt(meta, '邮件失败要看得见', 'A failed email stays visible'),
        tt(meta, '邮件只包含目标、类型、时间、原因或到期日。发送失败留在本地，不能显示成已发送。', 'The email contains only the target, kind, time, and the reason or expiry. A failed send stays visible locally and is not shown as sent.')));
    } else {
      built.questions.push(tt(meta, '提醒送到哪里？原话没写渠道，所以第一版只显示在产品里，不发邮件。', 'Where should the alert go? The idea did not say, so v1 only shows it in the product and does not send email.'));
    }
    built.requirements.push(requirement('P0', tt(meta, '频率是一个常量', 'The frequency is one constant'),
      tt(meta, '到期检查默认每天一次，写在常量里，界面能看到。不要做通用调度配置。', 'Expiry is checked once a day by default, as a visible constant. Do not build a scheduler UI.')));
    built.entities = [
      entity('Monitor', tt(meta, '一个被允许检查的目标。', 'One target you are allowed to check.'), ['target', 'ownershipConfirmed', 'createdAt']),
      entity('Observation', tt(meta, '一次检查的事实，不是邮件。', 'One check. Not an email.'), ['monitorId', 'checkedAt', 'certificateExpiresAt', 'domainExpiresAt', 'error']),
      entity('Alert', tt(meta, '一次去重后的提醒。', 'One deduped alert.'), ['dedupeKey', 'sentAt', 'channel', 'error'])
    ];
    built.flows = [
      tt(meta, '添加目标并确认所有权。不合法的目标加不进去。', 'Add a target and confirm you operate it. Illegal targets are not stored.'),
      tt(meta, '到点检查。每一跳都做地址校验。', 'When the tick fires, check it. Validate every hop.'),
      tt(meta, '写入观测。失败也写入原因。', 'Store the observation, including the reason when it fails.'),
      tt(meta, '需要提醒且没发过，才发出去。', 'Send only if an alert is due and was not sent.'),
      tt(meta, '续期后，新的到期日可以再次提醒。', 'After renewal, the new expiry date may alert again.')
    ];
    built.tech = [
      tt(meta, '一个定时任务加一份本地存储就够，不必先选云厂商。', 'One scheduled job and local storage are enough. Do not pick a cloud first.'),
      tt(meta, '本地开发时邮件打印到标准输出，用假时钟把日期拨到阈值当天。', 'In local development, print email to stdout and move a fake clock onto a threshold day.'),
      tt(meta, '不要在打开页面时同步地去连外网。', 'Do not call the network synchronously while a page is opening.')
    ];
    built.risks = [
      risk('SSRF', tt(meta, '用户填的 URL 加上重定向，就能打到 169.254.169.254。地址校验和钉住地址是 P0，不是加固项。', 'A user-supplied URL plus a redirect can reach 169.254.169.254. Address checks and pinning are P0, not hardening.')),
      risk(tt(meta, 'RDAP 字段不统一', 'RDAP fields are not uniform'),
        tt(meta, '解析失败就当未知，不要估一个好日子。', 'If parsing fails, store unknown. Do not estimate a comforting date.')),
      risk(tt(meta, '邮件进垃圾箱', 'Mail goes to spam'),
        tt(meta, '第一版不保证到达率，但本地要看得到「已尝试发送」或失败原因。', 'v1 does not promise delivery. Locally you still see “attempted” or the error.'))
    ];
    if (!flags.uptime) {
      built.questions.push(tt(meta, '站点完全不可达时要不要另外告警？原话没写，所以第一版只做到期。', 'Do you also want an alert when the site is simply down? That was not in the idea, so v1 is expiry only.'));
    }
    built.questions.push(tt(meta, '除了这一个收件人，还有没有必须抄送的人？没有的话就保持一个。', 'Does anyone else have to be copied? If not, keep a single recipient.'));
    built.milestones = [
      { id: 'M0', title: tt(meta, '假时钟，不联网', 'Fake clock, no network'), detail: tt(meta, '测试锁住：阈值只发一次、续期后重置、169.254.169.254 被拒绝、邮件不含正文。', 'Tests lock: a threshold sends once, renewal resets it, 169.254.169.254 is refused, and the email has no body.') },
      { id: 'M1', title: tt(meta, '一个你拥有的真实站点', 'One site you operate'), detail: tt(meta, '读到真实的证书到期日。邮件在本地模式打印出来。', 'Read a real certificate expiry. Local mode prints the email.') },
      { id: 'M2', title: tt(meta, '再加更不稳的数据源', 'Add the flaky source second'), detail: tt(meta, 'RDAP 放在证书检查已经在用之后。', 'Add RDAP after the certificate check is actually used.') }
    ];
    return built;
  }

  function buildTodo(meta) {
    var built = blankBuilt();
    built.covers = ['crud'];
    built.platforms = meta.platforms.length ? meta.platforms : [{ id: 'web', label: tt(meta, '网页', 'web'), inferred: true }];
    built.oneLiner = tt(meta,
      '在这一台设备上记下任务、标完成，刷新后还在。没有账号。',
      'Capture a task on this device, mark it done, and find it after a reload. No accounts.');
    built.problem = tt(meta,
      '任务掉在标签页和聊天草稿里。这是一台设备上的清单：记下、标完成、刷新后还在。它不是第二大脑。',
      'Tasks fall into tabs and chat drafts. This is a list on one device: capture, mark done, and find it after a reload. It is not a second brain.');
    built.assumptions = [
      tt(meta, '一个人，一个浏览器配置。', 'One person, one browser profile.'),
      tt(meta, '两个标签页同时写时，后写的覆盖先写的。第一版不承诺多标签安全。', 'Two tabs can overwrite each other. v1 does not promise multi-tab safety.'),
      tt(meta, '完成的任务留在列表里，这样误触可以撤销。单独的删除不做。', 'Done tasks stay on the list so a mis-tap can be undone. A separate delete is out.')
    ];
    built.goals = [
      tt(meta, '用非空标题新增一条任务。', 'Add a task with a non-empty title.'),
      tt(meta, '能标完成，也能撤销。', 'Mark it done, and undo that.'),
      tt(meta, '刷新后还在。核心路径不联网，也不出现登录。', 'A reload keeps it. The core path makes no network request and shows no login.')
    ];
    built.nonGoals = [
      tt(meta, '不做账号、同步、分享，也不做一份放在服务器上的副本。', 'No accounts, no sync, no sharing, and no hosted copy.'),
      tt(meta, '不做截止日期、标签、优先级，也不做自然语言收集箱。原话没要。', 'No due dates, tags, priorities, or a natural-language inbox. The idea did not ask.'),
      tt(meta, '不做原生 iOS / Android 客户端。', 'No native iOS or Android client.')
    ];
    built.stories = [
      story(tt(meta, '记下并标完成', 'Capture and complete'),
        meta.actor,
        tt(meta, '写下任务，之后标成完成', 'to write a task and later mark it done'),
        tt(meta, '清单上只剩我还欠的事', 'the list matches what I still owe'),
        [
          tt(meta, 'Given 应用已经打开', 'Given the app is open'),
          tt(meta, 'When 我输入非空标题并添加', 'When I enter a non-empty title and add it'),
          tt(meta, 'Then 它出现在未完成里', 'Then it shows among open tasks'),
          tt(meta, 'And 只有空格的标题被拒绝', 'And a title of only spaces is refused'),
          tt(meta, 'When 我标完成', 'When I mark it done'),
          tt(meta, 'Then 状态看得见，并且可以撤销', 'Then the done state is visible, and I can undo it')
        ]),
      story(tt(meta, '刷新后还在这台设备上', 'Still on this device after reload'),
        meta.actor,
        tt(meta, '重新打开后看到同一份清单', 'to see the same list when I come back'),
        tt(meta, '这台设备就是记录，而不是账号', 'this device is the record, not an account'),
        [
          tt(meta, 'Given 我添加过一条任务', 'Given I added a task'),
          tt(meta, 'When 我刷新', 'When I reload'),
          tt(meta, 'Then 任务还在，完成或未完成的状态不变', 'Then the task is still there, with the same done or open state'),
          tt(meta, 'And 这条路径没有登录，也没有网络请求', 'And this path has no sign-in and no network request')
        ])
    ];
    built.requirements = [
      requirement('P0', tt(meta, '新增、完成、撤销', 'Add, complete, undo'),
        tt(meta, '未完成的任务一眼能看出来。已完成的留在列表里，给撤销一个去处。空标题不保存。',
          'Open tasks are obvious. Done tasks stay so undo has somewhere to land. A blank title is not saved.')),
      requirement('P0', tt(meta, '刷新后还在', 'Reload keeps the list'),
        tt(meta, '存在本机。刷新恢复同样的任务和状态。存储失败时不要提示已保存。',
          'Store it on the device. Reload restores the same tasks and states. A failed write is not announced as saved.')),
      requirement('P0', tt(meta, '不联网，不登录', 'No network and no login'),
        tt(meta, '核心路径没有网络请求，也没有账号屏幕。', 'The core path makes no network request and has no account screen.'))
    ];
    built.entities = [
      entity('Task', tt(meta, '一条任务。', 'One task.'), ['id', 'title', 'status', 'createdAt', 'completedAt'])
    ];
    built.flows = [
      tt(meta, '打开。没有登录。', 'Open it. There is no sign-in.'),
      tt(meta, '输入标题。空的不加。', 'Type a title. An empty one does not add.'),
      tt(meta, '任务出现，并写到本机。', 'The task appears and is written locally.'),
      tt(meta, '标完成或撤销。再次写入。', 'Mark done or undo. Write again.'),
      tt(meta, '刷新，看到同一份清单。', 'Reload and see the same list.')
    ];
    built.tech = [
      tt(meta, '一个静态页面加 localStorage 就够。后端会违背原话。', 'One static page and localStorage is enough. A backend would contradict the idea.'),
      tt(meta, '用一行字说明：清掉站点数据，清单就没了。不要声称有备份。', 'One line in the UI: clearing site data deletes the list. Do not claim a backup.')
    ];
    built.risks = [
      risk(tt(meta, '本地数据被清掉', 'Local data gets wiped'),
        tt(meta, 'localStorage 满了或被清掉时，损失必须看得见。', 'If localStorage is full or cleared, the loss has to be visible.')),
      risk(tt(meta, '两个标签页互相同步掉', 'Two tabs overwrite each other'),
        tt(meta, '第一版接受后写覆盖，并在界面承认这一点。', 'v1 accepts last-write-wins and says so.'))
    ];
    built.questions = [
      tt(meta, '要不要单独的删除？第一版只用撤销完成来代替。', 'Do you need a separate delete? v1 uses undo instead.')
    ];
    built.milestones = [
      { id: 'M0', title: tt(meta, '存储逻辑先测', 'Test the storage logic first'), detail: tt(meta, '用假的 localStorage 锁住：新增、拒绝空标题、刷新、完成、撤销。', 'A fake localStorage locks add, blank-title rejection, reload, complete, and undo.') },
      { id: 'M1', title: tt(meta, '自己用一天', 'Use it for a day'), detail: tt(meta, '你自己的任务放进去。不好用的地方记下来，不要当时就做。', 'Put your own tasks in it. Write down what hurts. Do not build it yet.') },
      { id: 'M2', title: tt(meta, '同步仍然不做', 'Sync stays out'), detail: tt(meta, '除非你改了原话，否则不要加账号或同步。', 'Do not add accounts or sync unless the idea itself changes.') }
    ];
    return built;
  }

  function buildGeneric(meta) {
    var built = blankBuilt();
    built.mergeCaps = false;
    var goals = [];
    var stories = [];
    var requirements = [];
    var entities = [];
    var risks = [];
    var questions = [];
    var covers = [];
    for (var i = 0; i < meta.caps.length; i++) {
      var piece = meta.caps[i].realize(meta);
      covers.push(meta.caps[i].id);
      if (piece.goal) goals.push(piece.goal);
      if (piece.requirement) requirements.push(piece.requirement);
      if (piece.story && stories.length < 4) stories.push(piece.story);
      if (piece.risk) risks.push(piece.risk);
      if (piece.entity && !entities.some(function (e) { return e.name === piece.entity.name; })) entities.push(piece.entity);
      if (piece.questions) questions = questions.concat(piece.questions);
    }
    var capKeys = [];
    for (var c = 0; c < meta.caps.length; c++) capKeys = capKeys.concat(meta.caps[c].keys);
    for (var n = 0; n < meta.clauses.length; n++) {
      var clause = meta.clauses[n];
      if (clause.length < 8) continue;
      var hay = clause.toLowerCase();
      var covered = capKeys.some(function (key) {
        return key.length >= 2 && hay.indexOf(String(key).toLowerCase()) !== -1;
      });
      if (covered) continue;
      requirements.push(requirement('P0', clip(clause, 32),
        tt(meta,
          '来自原话：「' + clause + '」。验收时要能演示这句话，不要把相邻功能一起做了。',
          'From the idea: “' + clause + '”. Acceptance has to demonstrate this sentence, not the product next door.')));
      if (goals.length < 4) goals.push(clause);
    }
    if (!goals.length) {
      goals.push(tt(meta, '把原话收成一个可以演示的动作。', 'Turn the sentence into one action you can demo.'));
    }
    if (!stories.length) {
      stories.push(story(
        tt(meta, '按原话做出能看见的结果', 'Get a result you can see'),
        meta.actor,
        tt(meta, '按「' + meta.name + '」做完一次，并看到结果', 'to finish “' + meta.name + '” once and see the result'),
        tt(meta, '判断这是不是我想要的', 'I can tell whether this is what I wanted'),
        [
          tt(meta, 'Given 我按原话准备的内容', 'Given the content from the idea'),
          tt(meta, 'When 我做完这一次', 'When I finish this once'),
          tt(meta, 'Then 结果留在屏幕上，并且能对上原话', 'Then the result stays on screen and matches the sentence')
        ]));
    }
    if (!entities.length) {
      entities.push(entity(tt(meta, '条目', 'Item'),
        tt(meta, '原话没有规定数据结构。先用这一条，不要先设计平台。', 'The idea did not specify a schema. Start here. Do not design a platform first.'),
        ['id', 'title', 'status']));
    }
    risks.unshift(risk(tt(meta, '范围膨胀', 'Scope growth'),
      tt(meta, '原话里没出现的名词，不要自动长成页面。', 'Nouns that were not in the idea do not get their own screens.')));
    var platforms = meta.platforms.length ? meta.platforms : [{ id: 'web', label: tt(meta, '网页', 'web'), inferred: true }];
    var tech = [];
    if (meta.constraints.indexOf('local') !== -1 || meta.constraints.indexOf('noAuth') !== -1) {
      tech.push(tt(meta, '第一版不要后端。本机存储，刷新后还在。', 'No backend in v1. Store it on the device so a reload keeps it.'));
    } else if (platforms.some(function (p) { return p.id === 'cli'; })) {
      tech.push(tt(meta, '做成命令行。一次运行，一份输出，不建数据库。', 'Ship a CLI. One run, one output, no database.'));
    } else {
      tech.push(tt(meta, '先做能演示主路径的最小界面。原话没要求保存历史，就不要先上账号和数据库。', 'Build the smallest UI that demos the main path. If the idea did not ask to keep history, do not start with accounts and a database.'));
    }
    if (meta.constraints.indexOf('privacy') !== -1 || meta.constraints.indexOf('local') !== -1) {
      tech.push(tt(meta, '不要把用户正文默认发到第三方模型。', 'Do not send the user’s content to a third-party model by default.'));
    }
    questions.push(tt(meta, '怎样算做完？请用一个你能亲手走一遍的流程来回答。', 'What does done mean? Answer with a flow you can walk through yourself.'));
    built.covers = covers;
    built.oneLiner = clip(meta.stripped || meta.raw || meta.name, 160);
    built.problem = meta.raw
      ? tt(meta, '要做的是「' + meta.name + '」。这份规格只把已经说出的话收成可验收的条目，没有把相邻产品补进去。', 'This is “' + meta.name + '”. The spec only turns what was said into checks. It does not invent the adjacent product.')
      : tt(meta, '还没有输入想法。', 'No idea was given.');
    built.goals = goals.slice(0, 6);
    built.stories = stories.slice(0, 6);
    built.requirements = requirements;
    built.entities = entities;
    built.flows = [
      tt(meta, '读入一个符合原话的输入。空输入停下来。', 'Take one input that matches the idea. Stop on empty input.'),
      tt(meta, '走完主路径，留下看得见的结果。', 'Finish the main path and leave a visible result.'),
      tt(meta, '失败时展示原因，不填假数据。', 'On failure, show the cause. Do not fill in fake data.')
    ];
    built.tech = tech;
    built.risks = risks;
    built.questions = questions;
    built.platforms = platforms;
    return built;
  }

  function reason(meta) {
    var labels = meta.caps.map(function (cap) {
      return meta.language === 'en' ? cap.label.en : cap.label.zh;
    });
    var domain = meta.domain ? (meta.language === 'en' ? DOMAIN_LABELS[meta.domain].en : DOMAIN_LABELS[meta.domain].zh) : '';
    if (meta.confidence === 'low') {
      return tt(meta, '原话太短，或听不出可观察的动作。', 'The idea is too short, or it has no observable action.');
    }
    var bits = [];
    if (domain) bits.push(domain);
    if (labels.length) bits.push(labels.join(meta.language === 'en' ? ', ' : '、'));
    if (!bits.length) {
      return tt(meta, '原话没有对上现成的功能类型，所以只保留你写出的句子。', 'Nothing matched a known feature, so only the sentences you wrote are kept.');
    }
    return tt(meta,
      '按原话识别到：' + bits.join('；') + '。没写到的功能不会帮你补上。',
      'Read from the idea: ' + bits.join('; ') + '. Features you did not mention are not filled in.');
  }

  function baseline(meta) {
    return [
      requirement('P0', tt(meta, '空输入有明确反馈', 'Empty input is explicit'),
        tt(meta, '没有输入，或只有空格时，停下来说明缺什么。不要生成一份看起来完整的假结果。',
          'Whitespace-only input stops and says what is missing. Do not invent a complete-looking result.')),
      requirement('P0', tt(meta, '结果看得见，也能带走', 'The result is visible and portable'),
        tt(meta, '主路径的结果留在屏幕上，并且能复制或保存在本机。不要只弹一个马上消失的提示。',
          'The main result stays on screen and can be copied or saved locally. A toast that disappears is not the result.')),
      requirement('P0', tt(meta, '失败时说明原因', 'Failure states the cause'),
        tt(meta, '读不到数据、权限不够、超时或校验失败时，展示原因和下一步。禁止用编造的内容把失败填上。',
          'Missing data, denied permission, a timeout, or invalid input shows the cause and a next step. Never fill a failure with invented content.'))
    ];
  }

  function defaultMilestones(meta, name) {
    return [
      { id: 'M0', title: tt(meta, '用假数据走通主路径', 'Walk the main path on fake data'), detail: tt(meta, '不接外部服务。测试要锁住「' + name + '」的 P0 验收标准。', 'No external services. Tests lock the P0 acceptance checks for “' + name + '”.') },
      { id: 'M1', title: tt(meta, '一条真实路径', 'One real path'), detail: tt(meta, '只接一个真实来源，或你自己用一次。失败要看得见原因。', 'Connect one real source, or use it yourself. Failures show their cause.') },
      { id: 'M2', title: tt(meta, '只补仍然痛的部分', 'Add only what still hurts'), detail: tt(meta, '用过之后，如果某个开放问题仍然痛，再单独做。不要在 M0 并行打开。', 'After it is in use, build an open question only if it still hurts. Do not start it during M0.') }
    ];
  }

  function mergeCaps(meta, spec) {
    var covered = {};
    var covers = spec._covers || [];
    for (var i = 0; i < covers.length; i++) covered[covers[i]] = 1;
    for (var c = 0; c < meta.caps.length; c++) {
      var cap = meta.caps[c];
      if (covered[cap.id]) continue;
      var piece = cap.realize(meta);
      if (piece.requirement) spec.requirements.push(piece.requirement);
      if (piece.story && spec.stories.length < 6) spec.stories.push(piece.story);
      if (piece.risk) spec.risks.push(piece.risk);
      if (piece.entity && !spec.entities.some(function (e) { return e.name === piece.entity.name; })) spec.entities.push(piece.entity);
      if (piece.questions) spec.openQuestions = spec.openQuestions.concat(piece.questions);
      if (piece.goal) spec.goals.push(piece.goal);
    }
  }

  function addConstraintNotes(meta, spec) {
    var notes = {
      local: [tt(meta, '原话要求数据留在本机。', 'The idea says the data stays on this device.')],
      noAuth: [tt(meta, '原话要求不要账号。', 'The idea says no accounts.')],
      owned: [tt(meta, '只处理操作者有权检查的目标。', 'Only touch targets the operator is allowed to check.')],
      oss: [tt(meta, '原话要求开源。', 'The idea says this should be open source.')],
      privacy: [tt(meta, '不要把正文发到第三方。', 'Do not send the content to a third party.')]
    };
    for (var i = 0; i < meta.constraints.length; i++) {
      var line = notes[meta.constraints[i]];
      if (line) spec.assumptions.push(line[0]);
    }
  }

  function addStandardNonGoals(meta, spec) {
    var blob = spec.nonGoals.join('\n');
    var ids = {};
    for (var i = 0; i < meta.caps.length; i++) ids[meta.caps[i].id] = 1;
    if (!ids.pay && !/支付|订阅|计价|payment|pricing|subscription/i.test(blob)) {
      spec.nonGoals.push(tt(meta, '不做支付、订阅或计价。', 'No payments, subscriptions, or pricing.'));
    }
    var banAccounts = meta.constraints.indexOf('noAuth') !== -1 || (!ids.auth && !ids.collab);
    if (banAccounts && !/账号|登录|account|login|sign-in|sign up/i.test(blob)) {
      spec.nonGoals.push(tt(meta, '不做注册、登录和多用户账号。', 'No sign-up, login, or multi-user accounts.'));
    }
    var askedMobile = meta.platforms.some(function (p) { return p.id === 'mobile'; });
    if (!askedMobile && !/原生|iOS|Android/i.test(blob)) {
      spec.nonGoals.push(tt(meta, '不做原生 iOS / Android 客户端。', 'No native iOS or Android client.'));
    }
    if (!ids.chat && !/聊天|chatbot|chat box/i.test(blob)) {
      spec.nonGoals.push(tt(meta, '不做开放式聊天机器人。', 'No open-ended chatbot.'));
    }
    if (ids.collab && meta.constraints.indexOf('noAuth') !== -1) {
      spec.openQuestions.push(tt(meta,
        '你同时写了协作和不要登录。第一版用一个没有身份的链接，还是砍掉协作？',
        'You asked for collaboration and no accounts. For v1, is a link without identity enough, or do you drop collaboration?'));
    }
  }

  function applyLow(meta, spec) {
    spec.warning = tt(meta,
      '置信度低。这不是开工合同，只是一份提问清单。先回答开放问题，再重新运行；在那之前不要写代码。',
      'Low confidence. This is a question list, not a build contract. Answer the open questions and run it again. Do not write code yet.');
    spec.goals = [tt(meta, '把想法补成一句：谁，在什么情况下，怎样算做完。', 'Rewrite the idea as one sentence: who, in what situation, and what done looks like.')];
    spec.stories = [story(
      tt(meta, '先补全再动手', 'Fill the gap before building'),
      spec.audience[0].label,
      tt(meta, '在想法还只有几个字时拒绝把它打扮成规格', 'the tool to refuse to dress a few words up as a spec'),
      tt(meta, '没有人根据猜测开工', 'nobody starts from a guess'),
      [
        tt(meta, 'Given 输入少到看不出动作', 'Given an idea with no observable action'),
        tt(meta, 'When 有人要求开工', 'When someone asks to start building'),
        tt(meta, 'Then 先展示开放问题，并且不要输出一堆虚构功能', 'Then show the open questions and do not invent a feature list')
      ])];
    spec.requirements = [requirement('P0',
      tt(meta, '补全之前不要实现', 'Do not implement yet'),
      tt(meta, '用更具体的一两句话重新运行本工具。当前输出不能交给实现者。', 'Run the tool again with one or two concrete sentences. Do not hand this output to an implementer.'))];
    spec.entities = [];
    spec.flows = [];
    spec.tech = [];
    spec.risks = [risk(tt(meta, '用虚构规格开工', 'Building from a made-up spec'),
      tt(meta, '句子太短时，任何完整功能列表都是猜的。', 'When the sentence is this short, any full feature list is a guess.'))];
    spec.milestones = [{ id: 'M0', title: tt(meta, '回答问题', 'Answer the questions'), detail: tt(meta, '改写原话并重新生成。不要建功能。', 'Rewrite the idea and regenerate. Do not start a feature.') }];
    var extra = [
      tt(meta, '谁是第一个真实用户？', 'Who is the first real user?'),
      tt(meta, '他或她在什么情况下打开它？', 'In what situation do they open it?'),
      tt(meta, '怎样算做完，屏幕上应该多出什么？', 'What does done look like on screen?')
    ];
    spec.openQuestions = spec.openQuestions.concat(extra);
  }

  function labelOf(meta) {
    if (!meta.domain) return '';
    return meta.language === 'en' ? DOMAIN_LABELS[meta.domain].en : DOMAIN_LABELS[meta.domain].zh;
  }

  function finalize(meta, built) {
    var spec = {
      specVersion: 1,
      generator: 'idea-to-spec',
      generatorVersion: VERSION,
      language: meta.language,
      name: meta.name,
      oneLiner: built.oneLiner || clip(meta.stripped || meta.raw || meta.name, 160),
      problem: built.problem || '',
      sourceIdea: meta.raw,
      confidence: meta.confidence,
      confidenceReason: reason(meta),
      warning: null,
      audience: meta.audience,
      platforms: built.platforms && built.platforms.length ? built.platforms : [{ id: 'web', label: tt(meta, '网页', 'web'), inferred: true }],
      assumptions: built.assumptions.slice(),
      goals: built.goals.slice(),
      nonGoals: built.nonGoals.slice(),
      stories: built.stories.slice(),
      requirements: built.requirements.slice(),
      entities: built.entities.slice(),
      flows: built.flows.slice(),
      tech: built.tech.slice(),
      risks: built.risks.slice(),
      openQuestions: built.questions.slice(),
      milestones: built.milestones.slice(),
      _covers: built.covers || [],
      analysis: {
        domain: meta.domain,
        domainLabel: labelOf(meta),
        capabilities: meta.caps.map(function (cap) {
          return { id: cap.id, label: meta.language === 'en' ? cap.label.en : cap.label.zh };
        }),
        constraints: meta.constraints.slice(),
        clauses: meta.clauses.slice(),
        score: meta.score
      }
    };
    if (built.mergeCaps) mergeCaps(meta, spec);
    addConstraintNotes(meta, spec);
    spec.assumptions.unshift(tt(meta,
      '没写进功能需求的行为，都不是这一版的范围。',
      'Behavior that is not a functional requirement is out of scope for this version.'));
    addStandardNonGoals(meta, spec);
    if (meta.confidence === 'low') {
      applyLow(meta, spec);
    } else {
      spec.requirements = spec.requirements.concat(baseline(meta));
      if (!spec.milestones.length) spec.milestones = defaultMilestones(meta, spec.name);
      if (spec.tech.length) {
        spec.assumptions.push(tt(meta,
          '「技术方案」里的选型是建议，可以替换，但不能放宽非目标和 P0。',
          'The technical approach is a suggestion. You can swap tools, but you cannot relax non-goals or P0.'));
      }
    }
    if (meta.truncated) {
      spec.openQuestions.unshift(tt(meta, '原话超过 4000 字，只分析了前 4000 字。', 'The idea was longer than 4000 characters. Only the first 4000 were read.'));
    }
    spec.assumptions = dedupe(spec.assumptions);
    spec.goals = dedupe(spec.goals);
    spec.nonGoals = dedupe(spec.nonGoals);
    spec.openQuestions = dedupe(spec.openQuestions);
    spec.flows = dedupe(spec.flows);
    spec.tech = dedupe(spec.tech);
    spec.stories.forEach(function (item, index) { item.id = 'US-' + (index + 1); });
    spec.requirements.forEach(function (item, index) { item.id = 'FR-' + (index + 1); });
    delete spec._covers;
    return spec;
  }

  function emptySpec(language) {
    var meta = analyze('', language, false);
    meta.confidence = 'low';
    meta.score = 0;
    meta.name = language === 'en' ? 'Untitled idea' : '未命名想法';
    return finalize(meta, buildGeneric(meta));
  }

  function compileSpec(idea, options) {
    var original = String(idea == null ? '' : idea).replace(/\r\n/g, '\n').trim();
    var forced = options && options.lang;
    var language = forced === 'zh' || forced === 'en' ? forced : detectLang(original);
    if (!original) return emptySpec(language);
    var truncated = original.length > 4000;
    var raw = truncated ? original.slice(0, 4000) : original;
    var meta = analyze(raw, language, truncated);
    var built = meta.domain === 'github-pr' ? buildGithub(meta)
      : meta.domain === 'monitor' ? buildMonitor(meta)
      : meta.domain === 'todo' ? buildTodo(meta)
      : buildGeneric(meta);
    return finalize(meta, built);
  }

  function bullets(items) {
    if (!items || !items.length) return [];
    return items.map(function (item) { return '- ' + item; });
  }

  function numbered(items) {
    if (!items || !items.length) return [];
    return items.map(function (item, index) { return (index + 1) + '. ' + item; });
  }

  function section(lines, title, body) {
    lines.push('## ' + title, '');
    if (!body || !body.length) {
      lines.push('');
      return;
    }
    for (var i = 0; i < body.length; i++) lines.push(body[i]);
    lines.push('');
  }

  function quoteBlock(text) {
    var clean = String(text || '').replace(/```/g, "'''");
    if (!clean) return '>';
    return clean.split('\n').map(function (line) { return '> ' + line; }).join('\n');
  }

  function englishAs(label) {
    if (/^(a|an|the)\b/i.test(label)) return label;
    return (/^[aeiou]/i.test(label) ? 'an ' : 'a ') + label;
  }

  function confidenceWord(lang, level) {
    var words = lang === 'en'
      ? { high: 'high', medium: 'medium', low: 'low' }
      : { high: '高', medium: '中', low: '低' };
    return words[level] || level;
  }

  function renderMarkdown(spec, options) {
    var opt = options || {};
    var lang = spec.language === 'en' ? 'en' : 'zh';
    var H = headings(lang);
    var lines = [];
    lines.push('# ' + spec.name, '');
    if (spec.oneLiner) lines.push('> ' + spec.oneLiner, '');
    if (spec.warning) lines.push('> **' + spec.warning + '**', '');
    lines.push((lang === 'en' ? 'Confidence: ' : '置信度：') + confidenceWord(lang, spec.confidence) + (lang === 'en' ? '.' : '。'));
    lines.push(spec.confidenceReason, '');
    var capLabels = (spec.analysis.capabilities || []).map(function (cap) { return cap.label; });
    if (capLabels.length) lines.push((lang === 'en' ? 'Signals: ' : '识别：') + capLabels.join(lang === 'en' ? ', ' : '、'));
    if (spec.analysis.domainLabel) lines.push((lang === 'en' ? 'Scenario: ' : '场景：') + spec.analysis.domainLabel);
    if (spec.analysis.constraints && spec.analysis.constraints.length) {
      lines.push((lang === 'en' ? 'Constraints: ' : '约束：') + spec.analysis.constraints.join(lang === 'en' ? ', ' : '、'));
    }
    lines.push('', (lang === 'en' ? 'Original idea:' : '原话：'), '', quoteBlock(spec.sourceIdea), '');
    section(lines, H.problem, [spec.problem || '']);
    var audience = [];
    (spec.audience || []).forEach(function (item) {
      var mark = item.inferred ? (lang === 'en' ? ' (inferred)' : '（推断）') : '';
      audience.push('- ' + item.label + mark);
    });
    var platforms = (spec.platforms || []).map(function (item) {
      var mark = item.inferred ? (lang === 'en' ? ' (inferred, not a requirement)' : '（推断，不是需求）') : '';
      return item.label + mark;
    });
    if (platforms.length) {
      audience.push('');
      audience.push((lang === 'en' ? 'Suggested surface: ' : '建议形态：') + platforms.join(lang === 'en' ? ', ' : '、'));
    }
    section(lines, H.audience, audience);
    section(lines, H.assumptions, bullets(spec.assumptions));
    section(lines, H.goals, numbered(spec.goals));
    section(lines, H.nonGoals, bullets(spec.nonGoals));
    var storyLines = [];
    (spec.stories || []).forEach(function (item, index) {
      if (index) storyLines.push('');
      storyLines.push('### ' + item.id + ' ' + item.title, '');
      storyLines.push(lang === 'en'
        ? 'As ' + englishAs(item.as) + ', I want ' + item.want + ', so that ' + item.soThat + '.'
        : '作为' + item.as + '，我希望' + item.want + '，以便' + item.soThat + '。');
    });
    if (!storyLines.length) storyLines.push(lang === 'en' ? 'No stories yet.' : '还没有用户故事。');
    section(lines, H.stories, storyLines);
    var reqLines = [];
    (spec.requirements || []).forEach(function (item, index) {
      if (index) reqLines.push('');
      reqLines.push('### ' + item.id + ' ' + item.priority + ' · ' + item.title, '', item.detail);
    });
    if (!reqLines.length) reqLines.push(lang === 'en' ? 'No requirements yet.' : '还没有功能需求。');
    section(lines, H.requirements, reqLines);
    var checks = [];
    (spec.stories || []).forEach(function (item) {
      (item.acceptance || []).forEach(function (line, index) {
        checks.push('- [ ] ' + item.id + '.' + (index + 1) + ' ' + line);
      });
    });
    if (!checks.length) checks.push(lang === 'en' ? 'No acceptance checks yet.' : '还没有可以打勾的验收标准。');
    section(lines, H.acceptance, checks);
    var entityLines = [];
    (spec.entities || []).forEach(function (item, index) {
      if (index) entityLines.push('');
      entityLines.push('### ' + item.name, '');
      if (item.note) entityLines.push(item.note);
      (item.fields || []).forEach(function (field) { entityLines.push('- `' + field + '`'); });
    });
    if (!entityLines.length) entityLines.push(lang === 'en' ? 'No objects yet.' : '还没有核心对象。');
    section(lines, H.entities, entityLines);
    section(lines, H.flows, numbered(spec.flows));
    section(lines, H.tech, bullets(spec.tech));
    var riskLines = (spec.risks || []).map(function (item) { return '- **' + item.title + '.** ' + item.detail; });
    if (!riskLines.length) riskLines.push(lang === 'en' ? 'No risks listed.' : '还没有风险。');
    section(lines, H.risks, riskLines);
    section(lines, H.questions, numbered(spec.openQuestions));
    var miles = [];
    (spec.milestones || []).forEach(function (item, index) {
      if (index) miles.push('');
      miles.push('### ' + item.id + ' ' + item.title, '', item.detail);
    });
    if (!miles.length) miles.push(lang === 'en' ? 'No milestones yet.' : '还没有里程碑。');
    section(lines, H.milestones, miles);
    if (opt.handoff !== false) {
      section(lines, H.handoff, lang === 'en'
        ? ['Run `idea-to-spec --prompt` and paste the whole prompt to a coding agent. Do not add “finish the product”.', '', '> Implement P0 only. Do not build non-goals. You may swap the suggested stack, but you may not relax a boundary. On a failed fetch, say so. Do not invent the result.', '', 'When confidence is low, the prompt says to ask first. Do not write code from that output.']
        : ['运行 `idea-to-spec --prompt`，把整段提示词粘贴给编程助手。不要再补一句「把产品做完整」。', '', '> 只实现 P0。非目标不要做。技术方案可以换，但不能放宽边界。外部数据失败时说明原因，不要编造结果。', '', '置信度低时，提示词会要求先提问。那份输出不要拿去写代码。']);
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim() + '\n';
  }

  function renderPrompt(spec) {
    var body = renderMarkdown(spec, { handoff: false }).trim();
    var en = spec.language === 'en';
    var head;
    if (spec.confidence === 'low') {
      head = en
        ? [
          'Paste this whole prompt to a coding agent. Do not add a sentence that asks to expand the product.',
          '',
          'You are the implementer, not a product expander. Confidence is low, so do not write code.',
          'Ask the open questions one at a time and wait. This file is not a build contract.',
          'Do not invent user stories, screens, or a stack.'
        ]
        : [
          '把下面整段粘贴给编程助手。不要再加一句「帮我把产品做完整」。',
          '',
          '你是实现者，不是产品扩写器。置信度低，所以不要写代码。',
          '按开放问题向我提问，一次一个，等我回答。这不是开工合同。',
          '不要补用户故事、页面或技术栈。'
        ];
    } else {
      head = en
        ? [
          'Paste this whole prompt to a coding agent. Do not add a sentence that asks to expand the product.',
          '',
          'You are the implementer, not a product expander. Build the smallest running version and add tests that lock the acceptance checks.',
          'This spec is the contract before code, for one developer or a small team. It is not a roadmap.',
          '',
          'Rules:',
          '- Implement P0 requirements only. Do not sneak in P1.',
          '- Do not build anything listed under non-goals.',
          '- You may replace the suggested technical approach. You may not relax a non-goal or drop a P0.',
          '- If input is empty, data is missing, permission is denied, or a call times out, say so. Never invent the result.',
          '- Behavior that is not a functional requirement does not get built.',
          '',
          'Reply in this order:',
          '1. Acceptance map: each check (US-n.m) names the test that locks it, or says “cannot, because…”.',
          '2. The smallest running code.',
          '3. The non-goals you did not build.'
        ]
        : [
          '把下面整段粘贴给编程助手。不要再加一句「帮我把产品做完整」。',
          '',
          '你是实现者，不是产品扩写器。请实现最小可运行版本，并写上能锁住验收标准的测试。',
          '这是写代码前的合同，给独立开发者或小团队锁范围。不要把它扩成路线图。',
          '',
          '规则：',
          '- 只做优先级 P0 的功能需求。P1 不要顺手做。',
          '- 非目标里的东西不要加。',
          '- 「技术方案（建议）」可以换实现，但不能放宽非目标，也不能删掉 P0。',
          '- 输入为空、数据读不到、权限不足或超时时，说明原因。禁止编造结果。',
          '- 没写进功能需求的行为，都不要做。',
          '',
          '按这个顺序回复：',
          '1. 验收对照：每一条验收标准（US-n.m）对应哪个测试；做不到就写「做不到，因为…」。',
          '2. 最小可运行的代码。',
          '3. 你故意没做的非目标。'
        ];
    }
    return head.concat(['', en ? 'Spec:' : '规格：', '', body, '']).join('\n');
  }

  function storySentence(spec, item) {
    var unnamed = /还没写明|unspecified/i.test(item.as || '');
    var as = unnamed ? (spec.language === 'en' ? 'someone using it' : '使用它的人') : item.as;
    if (spec.language === 'en') {
      return 'As ' + (unnamed ? as : englishAs(as)) + ', I want ' + item.want + ', so that ' + item.soThat + '.';
    }
    return '作为' + as + '，我希望' + item.want + '，以便' + item.soThat + '。';
  }

  function renderPlain(spec) {
    var en = spec.language === 'en';
    var lang = en ? 'en' : 'zh';
    var lines = [];
    function add(title, body) {
      lines.push('## ' + title, '');
      body.forEach(function (line) { lines.push(line); });
      lines.push('');
    }
    lines.push('# ' + (spec.name || (en ? 'Untitled' : '未命名')), '');
    if (spec.oneLiner) lines.push(spec.oneLiner, '');
    if (spec.warning) lines.push(spec.warning, '');
    lines.push((en ? 'How sure: ' : '把握：') + confidenceWord(lang, spec.confidence));
    if (spec.confidenceReason) lines.push(spec.confidenceReason);
    lines.push('');
    add(en ? 'What this is' : '这是什么', [spec.problem || (en ? 'Nothing was said yet.' : '还没有说出要做什么。')]);
    var people = (spec.audience || []).map(function (item) {
      if (/还没写明|unspecified/i.test(item.label || '')) {
        return '- ' + (en ? 'Not named yet. Treat it as for yourself until you say who.' : '还没写是谁。先当成你自己用。');
      }
      return '- ' + item.label + (item.inferred ? (en ? ' (guessed from the sentence)' : '（按原话猜的）') : '');
    });
    add(en ? 'Who it is for' : '谁会用', people.length ? people : ['- ' + (en ? 'Not said.' : '还没写。')]);
    var goals = (spec.goals || []).map(function (goal, index) { return (index + 1) + '. ' + goal; });
    add(en ? 'Done looks like this' : '做成这样算完成', goals.length ? goals : [en ? 'Not written yet.' : '还没有。']);
    var uses = [];
    (spec.stories || []).forEach(function (item, index) {
      if (index) uses.push('');
      uses.push('### ' + item.title, '', storySentence(spec, item), '', en ? 'You can check it off when:' : '这样算做到了：');
      if (item.acceptance && item.acceptance.length) {
        item.acceptance.forEach(function (line) { uses.push('- ' + line); });
      } else {
        uses.push('- ' + (en ? 'Not written yet.' : '还没写。'));
      }
    });
    add(en ? 'How you would use it' : '你会怎么用', uses.length ? uses : [en ? 'No story yet.' : '还没有。']);
    var skipped = (spec.nonGoals || []).map(function (line) { return '- ' + line; });
    add(en ? 'Leave these out for now' : '先不要做', skipped.length ? skipped : ['- ' + (en ? 'Nothing listed.' : '没有。')]);
    var open = (spec.openQuestions || []).map(function (line, index) { return (index + 1) + '. ' + line; });
    add(en ? 'Not decided yet' : '还没定', open.length ? open : [en ? 'Nothing open.' : '没有。']);
    lines.push(en
      ? 'Priorities, risks, and the prompt for a coding agent stay in the full spec.'
      : '编号、风险和给编程助手的提示词在完整规格里，这里不放。');
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim() + '\n';
  }

  return {
    VERSION: VERSION,
    headings: headings,
    compileSpec: compileSpec,
    renderMarkdown: renderMarkdown,
    renderPlain: renderPlain,
    renderPrompt: renderPrompt
  };
});
