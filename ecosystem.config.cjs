// تشغيل إيواء كخدمة دائمة تعاد تلقائيًا:  pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [{
    name: 'iwaa',
    cwd: './apps/api',
    script: 'npm',
    args: 'run start',
    autorestart: true,
    max_restarts: 20,
    restart_delay: 3000,
    env: { NODE_ENV: 'production' },
  }],
};
