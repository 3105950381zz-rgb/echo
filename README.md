# Echo — 情感模拟器

> 创造一个你想念的人，和 TA 说说话。

## 一分钟启动

```bash
npm install      # 装依赖（只需一次）
node server.js   # 启动服务
```

打开 **http://localhost:3000**

## 功能

| 功能 | 说明 |
|------|------|
| 📱 手机适配 | 手机浏览器直接打开，触屏友好 |
| 📷 上传截图 | 上传聊天记录截图 → AI 自动分析性格 + 说话风格 → 生成角色 |
| ✍️ 手动创建 | 自己填写 TA 的信息 |
| 💬 流式对话 | 字一个字地出，像真人聊天 |
| 🧠 长期记忆 | AI 会自动记住聊过的内容，每 5 轮总结一次 |
| 🔑 自带 Key | 用自己的 DeepSeek API Key，成本可控 |

## 使用流程

1. 打开页面 → 弹出 API Key 输入框
2. 去 [platform.deepseek.com](https://platform.deepseek.com) 注册拿 Key（新用户送 500 万 token）
3. 选择方式：
   - **上传聊天记录截图** → AI 自动分析生成角色
   - **手动填写** → 自己写性格、风格、故事
4. 开始聊天 → AI 会记住你们聊过的事

## 部署上线（不崩方案）

### 方案 A：Zeabur（推荐，适合国内用户，¥10-30/月）

```bash
# 1. 把项目推到 GitHub
git init && git add . && git commit -m "init"
# 去 github.com 建仓库，推上去

# 2. 注册 zeabur.com → 新建项目 → 关联 GitHub 仓库
# 3. Zeabur 自动部署，自动 HTTPS
# 4. 在 Zeabur 后台设置环境变量：
#    DEEPSEEK_API_KEY=你的key
#    PORT=3000
```

优势：国内访问快、自动 HTTPS、自动重启、有免费额度

### 方案 B：阿里云轻量服务器（最有掌控力，50 元/月）

```bash
# 1. 买一台阿里云轻量服务器（香港节点不用备案）
# 2. SSH 连上去，装 Node.js
# 3. 上传项目
# 4. 安装 pm2 保持运行：
npm install -g pm2
pm2 start server.js --name echo
pm2 save
pm2 startup
# 5. 装 nginx 做反向代理 + HTTPS（certbot）
```

优势：完全可控、不依赖第三方平台

### 方案 C：Railway.app（最省事，$5/月）

```bash
# 注册 railway.app → GitHub 登录 → New Project → 选仓库
# 自动部署，自动 HTTPS
# 环境变量加 DEEPSEEK_API_KEY
```

## 技术栈

- 后端：Node.js + Express
- AI：DeepSeek API（OpenAI 兼容，1 元/百万 token）
- OCR：Tesseract.js（截图文字识别）
- 存储：JSON 文件 + 图片临时存储
- 前端：纯 HTML/CSS/JS（无框架，手机自适应）

## 目录结构

```
emotional-agent/
├── server.js        # 后端服务（OCR + 记忆 + 对话）
├── package.json     # 依赖
├── .env             # API Key
├── data/            # 角色、会话、记忆数据（自动创建）
├── uploads/         # 截图临时存储（自动清理）
└── public/
    └── index.html   # 前端页面（手机适配）
```
