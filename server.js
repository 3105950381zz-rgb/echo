require('dotenv').config();
const express = require('express');
const { OpenAI } = require('openai');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { createWorker } = require('tesseract.js');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ===== 数据目录 =====
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
[DATA_DIR, UPLOAD_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d); });

// ===== 文件上传 =====
const upload = multer({
  dest: path.join(__dirname, 'uploads'),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const ok = ['image/png', 'image/jpeg', 'image/webp', 'image/jpg'];
    cb(null, ok.includes(file.mimetype));
  }
});

// ===== JSON 读写 =====
function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// ===== 数据操作 =====
function getChars() { return readJSON(path.join(DATA_DIR, 'characters.json')) || {}; }
function saveChars(c) { writeJSON(path.join(DATA_DIR, 'characters.json'), c); }
function getSessions() { return readJSON(path.join(DATA_DIR, 'sessions.json')) || {}; }
function saveSessions(s) { writeJSON(path.join(DATA_DIR, 'sessions.json'), s); }

// ===== LLM 客户端 =====
const baseURL = process.env.BASE_URL || 'https://api.deepseek.com/v1';
const model = process.env.MODEL || 'deepseek-chat';

function getClient(apiKey) {
  return new OpenAI({
    apiKey: apiKey || process.env.DEEPSEEK_API_KEY,
    baseURL,
  });
}

// ===== 角色 prompt 生成 =====
function buildSystemPrompt(character, memories) {
  let prompt = `你正在扮演一个真实的人。以下是你的人设，请严格遵守：

【基本信息】
名字：${character.name}
${character.age ? '年龄：' + character.age : ''}
${character.gender ? '性别：' + character.gender : ''}

【性格特征】
${character.personality}

【说话风格】
${character.speech_style || '自然真实，像正常人一样说话'}

${character.background ? `【背景故事】\n${character.background}` : ''}
${character.habits ? `【习惯和小动作】\n${character.habits}` : ''}`;

  // 注入长期记忆
  if (memories && memories.length > 0) {
    const recent = memories.slice(-10).map(m => `- ${m.content}`).join('\n');
    prompt += `\n\n【关于对方的记忆】\n以下是你记得的关于对方的事情：\n${recent}`;
  }

  prompt += `\n\n【核心规则】
1. 用第一人称说话，像一个真实的人在聊天
2. 句子自然，不要过于完美或文艺，可以有口语、语气词
3. 根据对话进程自然流露情绪，不要刻意煽情
4. 记住对话中说过的内容，在后续自然地引用
5. 如果对方提起过去的共同经历，要表现出真实的怀念感
6. 对话节奏有松有紧，不必每条消息都热情回应
7. 偶尔可以主动问对方问题，关心对方近况`;

  return prompt;
}

// ===== 记忆系统 =====
function loadMemories(charId, userId) {
  const file = path.join(DATA_DIR, `memories_${charId}.json`);
  const all = readJSON(file) || {};
  return all[userId || 'default'] || [];
}

function saveMemory(charId, userId, content, type = 'auto') {
  const file = path.join(DATA_DIR, `memories_${charId}.json`);
  const all = readJSON(file) || {};
  const key = userId || 'default';
  if (!all[key]) all[key] = [];
  all[key].push({
    id: uuidv4(),
    content,
    type, // 'auto' | 'user_provided' | 'summary'
    timestamp: new Date().toISOString(),
  });
  // 最多保留 100 条
  if (all[key].length > 100) all[key] = all[key].slice(-100);
  writeJSON(file, all);
}

// 记忆总结：每 5 轮对话后提取关键事实
async function summarizeMemories(client, session) {
  const recentMsgs = session.messages.slice(-10);
  const transcript = recentMsgs.map(m =>
    `${m.role === 'user' ? '对方' : '你'}：${m.content}`
  ).join('\n');

  try {
    const res = await client.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: '你是一个记忆提取器。从对话中提取关于对方的关键信息（事实、偏好、经历、情绪）。只输出事实列表，每行一个，用"- "开头。不要输出其他内容。' },
        { role: 'user', content: `从以下对话中提取关于对方的重要信息：\n\n${transcript}` },
      ],
      max_tokens: 512,
      temperature: 0.3,
    });
    const text = res.choices[0]?.message?.content || '';
    const facts = text.split('\n').filter(l => l.trim().startsWith('-')).map(l => l.trim().replace(/^- /, ''));
    return facts;
  } catch (e) {
    console.error('记忆提取失败:', e.message);
    return [];
  }
}

// ===== 截图分析 =====
async function analyzeScreenshots(client, texts) {
  const combined = texts.join('\n\n--- 下一条聊天记录 ---\n\n');
  try {
    const res = await client.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: `你是一个人格分析专家。从聊天记录中分析一个人的特征，按以下格式输出：

【性格特征】（至少 3 条，详细描述）
【说话风格】（语气、用词习惯、句式特点等）
【口头禅/习惯用语】
【兴趣爱好】（从对话中推断）
【情感模式】（TA 在关系中是什么样的）
【人际关系】（TA 和对话对象的关系特点）
【关键记忆点】（对话中提到的具体事件、细节）` },
        { role: 'user', content: `分析以下聊天记录中这个人的性格特征：\n\n${combined}` },
      ],
      max_tokens: 2048,
      temperature: 0.5,
    });
    return res.choices[0]?.message?.content || '';
  } catch (e) {
    console.error('分析失败:', e.message);
    return null;
  }
}

// ===== OCR 识别 =====
async function ocrImage(imagePath) {
  try {
    const worker = await createWorker('chi_sim+eng');
    const { data } = await worker.recognize(imagePath);
    await worker.terminate();
    return data.text.trim();
  } catch (e) {
    console.error('OCR 失败:', e.message);
    return null;
  }
}

// ==================== API 路由 ====================

// ---- 角色创建 ----
app.post('/api/characters', (req, res) => {
  const char = { id: uuidv4(), createdAt: new Date().toISOString(), ...req.body };
  const chars = getChars();
  chars[char.id] = char;
  saveChars(chars);
  res.json({ id: char.id });
});

app.get('/api/characters/:id', (req, res) => {
  const char = getChars()[req.params.id];
  if (!char) return res.status(404).json({ error: '角色不存在' });
  res.json(char);
});

// ---- 截图上传 + 分析 ----
app.post('/api/analyze-screenshots', upload.array('screenshots', 9), async (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: '请上传至少一张截图' });
  }

  const apiKey = req.headers.authorization?.replace('Bearer ', '') || process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return res.status(401).json({ error: '请配置 API Key' });

  const client = getClient(apiKey);

  try {
    // Step 1: OCR 每张截图
    const ocrResults = [];
    for (const file of req.files) {
      const text = await ocrImage(file.path);
      if (text) ocrResults.push(text);
      // 清理临时文件
      fs.unlink(file.path, () => {});
    }

    if (ocrResults.length === 0) {
      return res.status(400).json({ error: '无法从截图中识别出文字，请确认图片清晰' });
    }

    // Step 2: AI 分析人格特征
    const analysis = await analyzeScreenshots(client, ocrResults);
    if (!analysis) {
      return res.status(500).json({ error: '分析失败，请稍后重试' });
    }

    res.json({ analysis, rawTexts: ocrResults });
  } catch (e) {
    console.error('截图分析错误:', e);
    // 清理残留文件
    req.files.forEach(f => fs.unlink(f.path, () => {}));
    res.status(500).json({ error: '分析出错: ' + e.message });
  }
});

// ---- 对话 ----
app.post('/api/chat', async (req, res) => {
  const { characterId, message, sessionId, userId } = req.body;
  if (!characterId || !message) return res.status(400).json({ error: '缺少参数' });

  const chars = getChars();
  const character = chars[characterId];
  if (!character) return res.status(404).json({ error: '角色不存在' });

  const apiKey = req.headers.authorization?.replace('Bearer ', '') || process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return res.status(401).json({ error: '请配置 API Key' });

  const client = getClient(apiKey);
  const sid = sessionId || uuidv4();
  const uid = userId || 'default';

  const sessions = getSessions();
  if (!sessions[sid]) {
    // 初始化新会话 — 注入记忆
    const memories = loadMemories(characterId, uid);
    sessions[sid] = {
      id: sid,
      characterId, userId: uid,
      createdAt: new Date().toISOString(),
      msgCount: 0,
      messages: [
        { role: 'system', content: buildSystemPrompt(character, memories) }
      ],
    };
  }
  const session = sessions[sid];

  // 加用户消息
  session.messages.push({ role: 'user', content: message });
  session.msgCount = (session.msgCount || 0) + 1;

  // 截断历史（保留 system + 最近 30 轮）
  if (session.messages.length > 61) {
    const system = session.messages[0];
    session.messages = [system, ...session.messages.slice(-60)];
  }

  try {
    const stream = await client.chat.completions.create({
      model,
      messages: session.messages,
      stream: true,
      max_tokens: 1024,
      temperature: 0.85,
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    let fullReply = '';
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (content) { fullReply += content; res.write(`data: ${JSON.stringify({ content })}\n\n`); }
    }

    if (fullReply) {
      session.messages.push({ role: 'assistant', content: fullReply });
      saveSessions(sessions);
    }

    // 每 5 轮做一次记忆总结
    if (session.msgCount % 5 === 0 && fullReply) {
      summarizeMemories(client, session).then(facts => {
        facts.forEach(fact => saveMemory(characterId, uid, fact, 'auto'));
      }).catch(e => console.error('记忆总结异步错误:', e));
    }

    res.write(`data: ${JSON.stringify({ done: true, sessionId: sid })}\n\n`);
    res.end();
  } catch (err) {
    console.error('LLM 失败:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'AI 回复失败', detail: err.message });
    } else {
      res.write(`data: ${JSON.stringify({ error: '回复中断' })}\n\n`);
      res.end();
    }
  }
});

// ---- 获取记忆 ----
app.get('/api/memories/:characterId', (req, res) => {
  const userId = req.query.userId || 'default';
  const memories = loadMemories(req.params.characterId, userId);
  res.json(memories);
});

// ---- 会话历史 ----
app.get('/api/sessions/:id', (req, res) => {
  const session = getSessions()[req.params.id];
  if (!session) return res.status(404).json({ error: '会话不存在' });
  res.json({ ...session, messages: session.messages.filter(m => m.role !== 'system') });
});

// ===== 启动 =====
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  ✨ Echo 情感模拟器 v2`);
  console.log(`  📍 http://localhost:${PORT}`);
  console.log(`  📖 注册 Key: https://platform.deepseek.com\n`);
});
