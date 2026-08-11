/**
 * SVN 选择性提交 UI 冒烟测试：
 *   node scripts/e2e-svn-commit.mjs <工作副本路径> [baseUrl]
 * 需先启动服务并准备一个含“已修改 + 未版本控制”文件的工作副本。
 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';

const wc = process.argv[2];
const baseUrl = process.argv[3] || 'http://localhost:8786';
const edgePath = process.env.EDGE_PATH
  || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

if (!wc) {
  console.error('请提供工作副本路径参数。');
  process.exit(1);
}

const errors = [];
let step = 0;
function ok(name) {
  step += 1;
  console.log(`  ✓ [${step}] ${name}`);
}
async function waitForText(page, selector, text, timeout = 15000) {
  await page.waitForFunction(
    (sel, expected) => {
      const el = document.querySelector(sel);
      return el && el.textContent && el.textContent.includes(expected);
    },
    { timeout },
    selector,
    text
  );
}

const browser = await puppeteer.launch({
  executablePath: edgePath,
  headless: true,
  args: ['--disable-gpu', '--no-first-run']
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1680, height: 2200 });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });

  await page.goto(baseUrl, { waitUntil: 'networkidle2', timeout: 30000 });
  await waitForText(page, '#appReady', 'ready');

  // 打开工作副本目录作为项目
  const wcPosix = wc.replace(/\\/g, '/');
  await page.evaluate(root => {
    document.getElementById('projectRootInput').value = root;
  }, wcPosix);
  await page.click('#openProjectBtn');
  await waitForText(page, '#levelList', 'Level_1.json');
  ok('打开工作副本目录');

  // 刷新 SVN 状态
  await page.click('#svnRefreshBtn');
  await waitForText(page, '#svnStatusList', 'Level_1.json');
  console.log('  [debug] svnStatusList =', (await page.$eval('#svnStatusList', el => el.textContent)).replace(/\s+/g, ' ').slice(0, 300));
  console.log('  [debug] svnError =', await page.$eval('#svnCliText', el => el.textContent));
  await waitForText(page, '#svnStatusList', 'Level_2.json');
  ok('SVN 状态刷新：Level_1（已修改）与 Level_2（未版本控制）均显示');

  // 默认勾选：M 勾选、? 不勾选
  const defaults = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#svnStatusList .svn-status-row'));
    const level1 = rows.find(row => row.textContent.includes('Level_1.json'));
    const level2 = rows.find(row => row.textContent.includes('Level_2.json'));
    return {
      level1: level1 ? level1.querySelector('input').checked : null,
      level2: level2 ? level2.querySelector('input').checked : null
    };
  });
  if (defaults.level1 !== true) throw new Error(`已修改文件默认未勾选：${JSON.stringify(defaults)}`);
  if (defaults.level2 !== false) throw new Error(`未版本控制文件应默认不勾选：${JSON.stringify(defaults)}`);
  ok('默认勾选符合预期（M 勾选 / ? 不勾选）');

  // 勾选 Level_2.json（未版本控制）
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#svnStatusList .svn-status-row'));
    const level2 = rows.find(row => row.textContent.includes('Level_2.json'));
    const checkbox = level2.querySelector('input');
    checkbox.click();
  });
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#svnStatusList .svn-status-row'));
    const level2 = rows.find(row => row.textContent.includes('Level_2.json'));
    if (!level2.querySelector('input').checked) throw new Error('Level_2 勾选失败');
  });
  ok('勾选未版本控制文件 Level_2.json');

  // 填写提交说明并提交
  await page.evaluate(() => {
    const el = document.getElementById('svnCommitMessage');
    el.value = 'E2E 提交测试';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#svnCommitBtn');
  await page.waitForSelector('#confirmDialog.open', { timeout: 5000 });

  // 断言确认弹窗只有 1 个“取消”按钮
  const cancelCount = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#confirmDialog button'))
      .filter(button => button.textContent.trim() === '取消' && !button.classList.contains('hidden'))
      .length;
  });
  if (cancelCount !== 1) throw new Error(`确认弹窗“取消”按钮数量应为 1，实际 ${cancelCount}`);
  ok('确认弹窗仅有一个“取消”按钮');

  await page.click('#confirmPrimaryBtn');
  await waitForText(page, '#toast', '提交完成', 30000);
  ok('SVN 提交完成提示出现');

  // 不应出现“提交可能未生效”的告警
  const pendingAlert = await page.evaluate(() => document.getElementById('confirmDialog').classList.contains('open'));
  if (pendingAlert) {
    const title = await page.$eval('#confirmTitle', el => el.textContent);
    if (title.includes('提交可能未生效')) throw new Error('提交后仍有文件处于未提交状态');
  }
  ok('提交后无“提交可能未生效”告警');
} finally {
  await browser.close();
}

if (errors.length) {
  console.error('\n页面 JS 错误：');
  for (const message of errors.slice(0, 20)) console.error('  ' + message);
  process.exitCode = 1;
}
