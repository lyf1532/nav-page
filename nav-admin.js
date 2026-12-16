/* =========================================================
 *  nav-admin.js
 *  共享的“无服务器后端”访问库：账号体系 + 导航数据 API。
 *  前端（index.html）和后台（admin.html）共用。
 *  当后端未配置（Cloudflare D1 未绑定）时，configured 为 false。
 * ========================================================= */
(function () {
  "use strict";

  var TOKEN_KEY = "nav_admin_token";
  var EXPIRES_KEY = "nav_admin_expires";

  function getToken() {
    var expires = Number(localStorage.getItem(EXPIRES_KEY) || 0);
    if (expires && expires < Date.now()) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(EXPIRES_KEY);
      return "";
    }
    return localStorage.getItem(TOKEN_KEY) || "";
  }
  function setToken(token, expiresAt) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EXPIRES_KEY, String(expiresAt || Date.now() + 30 * 24 * 60 * 60 * 1000));
  }
  function clearToken() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EXPIRES_KEY);
  }

  function api(path, options) {
    options = options || {};
    var headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    var token = getToken();
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var err = new Error(data && data.error ? data.error : "请求失败：" + res.status);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  var statusPromise = null;
  function setupStatus(force) {
    if (force || !statusPromise) {
      statusPromise = fetch("/api/setup/status", { cache: "no-store" })
        .then(function (res) {
          if (!res.ok) return { configured: false, hasAdmin: false, dataExists: false };
          return res.json();
        })
        .catch(function () {
          return { configured: false, hasAdmin: false, dataExists: false };
        });
    }
    return statusPromise;
  }

  window.NavAdmin = {
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    setupStatus: setupStatus,

    register: function (username, password) {
      return api("/api/auth/register", { method: "POST", body: { username: username, password: password } }).then(function (res) {
        setToken(res.token, res.expiresAt);
        return res;
      });
    },
    login: function (username, password) {
      return api("/api/auth/login", { method: "POST", body: { username: username, password: password } }).then(function (res) {
        setToken(res.token, res.expiresAt);
        return res;
      });
    },
    logout: function () {
      return api("/api/auth/logout", { method: "POST" }).catch(function () {}).then(function () {
        clearToken();
        return { ok: true };
      });
    },
    me: function () {
      return api("/api/auth/me");
    },
    changePassword: function (oldPassword, newPassword) {
      return api("/api/auth/password", { method: "POST", body: { oldPassword: oldPassword, newPassword: newPassword } });
    },

    getData: function () {
      return api("/api/data");
    },
    putData: function (links) {
      return api("/api/data", { method: "PUT", body: { links: links } });
    },

    // 手动上传图标：把图片压缩成 64x64 PNG 的 Data URL，直接存入站点数据的 icon 字段
    readIconFile: function (file) {
      return new Promise(function (resolve, reject) {
        if (!file) { reject(new Error("未选择文件")); return; }
        if (!/^image\//i.test(file.type || "")) { reject(new Error("请选择图片文件")); return; }
        if (file.size > 5 * 1024 * 1024) { reject(new Error("图片不能超过 5MB")); return; }
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error("文件读取失败")); };
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            try {
              var size = 64;
              var w = img.naturalWidth || img.width || size;
              var h = img.naturalHeight || img.height || size;
              var scale = Math.min(size / w, size / h);
              var dw = Math.max(1, Math.round(w * scale));
              var dh = Math.max(1, Math.round(h * scale));
              var canvas = document.createElement("canvas");
              canvas.width = size;
              canvas.height = size;
              var ctx = canvas.getContext("2d");
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = "high";
              ctx.drawImage(img, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
              resolve(canvas.toDataURL("image/png"));
            } catch (e) {
              reject(new Error("图片处理失败"));
            }
          };
          img.onerror = function () { reject(new Error("无法解析该图片")); };
          img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      });
    },
  };
})();
