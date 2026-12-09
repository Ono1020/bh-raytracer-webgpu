import { defineConfig } from 'vite';

export default defineConfig({
  // 独自ドメインルート配信およびサブパス配信の双方に対応するため相対ベースを使用
  base: './',
  build: {
    target: 'es2022',
  },
});
