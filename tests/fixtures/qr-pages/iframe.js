// localhost のページから 127.0.0.1 の中身を読み込み、別オリジンの iframe にする。
window.document.getElementById('frame').src =
  `http://127.0.0.1:${window.location.port}/qr-pages/iframe-inner.html`;
