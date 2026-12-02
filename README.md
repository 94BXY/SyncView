<div align="center">
  <img src="build/icon.png" width="128" height="128" alt="SyncView Logo" />
  <h1>聚屏 SyncView</h1>
  <p><strong>多平台无限多屏 · 0.1 秒级手动时移对齐桌面直播客户端</strong></p>
  <p>支持 <strong>哔哩哔哩 · 斗鱼 · 虎牙 · 抖音</strong> 四大直播平台同屏混排观看</p>
</div>

---

## 核心特性

- **无限多屏自由同看**：突破传统 4 格限制，支持任意增加直播窗口，支持 `1 / 2 / 3 / 4` 列网格切换、单窗跨列放大、**单格聚焦发声 / 自由混音**一键切换。
- **60 秒本地环形缓冲 & 手动对齐滑块**：内置 `0.0s ~ -60.0s` 时移延迟滑块与 `±0.2s / ±1s` 微调按钮，轻松抹平官方主舞台与主播二路解说之间的时间差，告别抢先剧透。
- **四平台独立加密登录**：
  - 独立 Session 弹出各平台官方登录页，Cookie 使用系统级 `safeStorage` 加密存储在本地；
  - 登录后自动解锁原画高帧率画质、自动同步各平台**关注主播列表**；
  - 观看时自动发送进房心跳保留观看记录，单窗更支持一键切换**官方网页内嵌模式**（共享登录态，直接发弹幕/送礼互动）。
- **内置 Evo Apex 赛事与选手名单**：实时同步 [Evo-Apex](https://github.com/Evo-Apex/Evo) 赛事日程、主舞台导播流、战队与职业选手开播状态，同时支持粘贴任意直播间链接**自定义添加主播**。

---

## 下载安装

可直接前往 [**Releases**](../../releases) 页面下载免安装便携版 `SyncView-0.1.0-portable.exe` 双击运行。

---

## 本地开发与构建

环境要求：**Node.js 20+**（Windows 10/11 x64）

```bash
# 安装依赖
npm install

# 启动开发模式
npm run dev

# 编译生产包并运行
npm start

# 打包 Windows 便携版 .exe（输出至 release/ 目录）
npm run pack
```

---

## 致谢与参考

- 赛事数据与部分平台协议思路参考自 [Evo-Apex/Evo](https://github.com/Evo-Apex/Evo) 与 [PureLive](https://github.com/wzgrx/PureLive)
- 时移对齐灵感参考自 [Fy1ng/Fy1Sync](https://github.com/Fy1ng/Fy1Sync)
