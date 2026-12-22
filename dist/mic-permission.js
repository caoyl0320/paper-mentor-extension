"use strict";
(() => {
  // src/mic-permission/index.ts
  var btn = document.getElementById("btn-grant-mic");
  var statusEl = document.getElementById("mic-status");
  function showStatus(msg, ok) {
    statusEl.textContent = msg;
    statusEl.className = `status ${ok ? "ok" : "err"}`;
  }
  async function requestMic() {
    btn.disabled = true;
    btn.textContent = "⏳ 请在浏览器上方弹窗点击「允许」...";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      showStatus("✅ 麦克风授权成功！正在返回侧边栏，现在可以直接和论文导师语音对话了。", true);
      btn.textContent = "✅ 已授权成功";
      chrome.runtime.sendMessage({ type: "MIC_PERMISSION_GRANTED" }).catch(() => {
      });
      window.setTimeout(() => {
        window.close();
      }, 1200);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "🔄 重试开启麦克风授权";
      showStatus(
        `❌ 授权未成功（${err.message || String(err)}）。请检查浏览器地址栏右侧的麦克风图标是否被设为「禁止」，或系统是否已连接麦克风。`,
        false
      );
    }
  }
  btn.addEventListener("click", requestMic);
})();
