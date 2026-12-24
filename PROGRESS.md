# 进度记录

- **步骤**：E2（Google 表格后端）
- **状态**：awaiting_acceptance
- **测试数**：30（`node --test` 通过 30，失败 0）

## 改动文件

- `backend/Code.gs`（新增）
- `backend/部署说明.md`（新增）
- `admin.html`（新增）
- `js/admin.js`（新增）
- `js/core/admin.js`（新增）
- `js/config.js`（新增 `BACKEND_URL`、`ADMIN_PASSCODE`）
- `js/submit.js`（接入 `assign`/`checkCode`/`submit1`/`submit2`/`stats`，`text/plain` 防跨域预检，空地址本地模拟）
- `js/app.js`（第一次改用服务端 `assign`，第二次改用 `checkCode`）
- `css/style.css`（补充管理页密码输入框手机端尺寸）
- `tests/e2.test.js`（新增 12 条测试）
- `PROGRESS.md`

## 未完成项

- 沙箱无真实 Google 账号，未实际绑定 Google 表格部署 `backend/Code.gs` 并实测线上 Apps Script Web 应用读写与 `LockService` 并发锁（待监督者按 `backend/部署说明.md` 部署后填入 `BACKEND_URL` 验证）。
- 沙箱无真实手机浏览器环境，未在真机中实测跨域提交、断网待重试队列恢复与 `admin.html` 导出 CSV 下载。
- 正式实验题目、解析与量表仍为 `js/config.js` 中的“示例”占位材料。
