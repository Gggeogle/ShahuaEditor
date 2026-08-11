/**
 * 编辑器 UI 冒烟测试（可选工具）：
 *   node scripts/e2e-smoke.mjs [baseUrl]
 * 需要先启动本地服务（npm run server），并使用 Edge/Chrome。
 * 环境变量 EDGE_PATH 可指定浏览器路径。
 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import os from 'node:os';

const baseUrl = process.argv[2] || 'http://localhost:8786';
const edgePath = process.env.EDGE_PATH
  || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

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

async function clickByText(page, selector, text) {
  const clicked = await page.evaluate((sel, expected) => {
    const elements = Array.from(document.querySelectorAll(sel));
    const target = elements.find(el => (el.textContent || '').trim().includes(expected));
    if (!target) return false;
    target.click();
    return true;
  }, selector, text);
  if (!clicked) throw new Error(`未找到可点击元素 ${selector} 包含文本 ${text}`);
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

  // ---- 0. 打开示例项目 ----
  const sampleProject = path.join(process.cwd(), 'sample-project').replace(/\\/g, '/');
  await page.evaluate(root => {
    document.getElementById('projectRootInput').value = root;
  }, sampleProject);
  await page.click('#openProjectBtn');
  await waitForText(page, '#levelList', 'Level_1.json');
  ok('打开示例项目，模板关卡 Level_1.json 已加载');

  // ---- 1. 打开含正常关卡 + 错误文件的目录 ----
  const fixture = path.join(os.tmpdir(), 'level-e2e').replace(/\\/g, '/');
  await page.evaluate(root => {
    document.getElementById('projectRootInput').value = root;
  }, fixture);
  await page.click('#openProjectBtn');
  await waitForText(page, '#levelList', 'Level_4.json');
  await waitForText(page, '#levelList', 'notes.json');
  await waitForText(page, '#levelList', '读取失败');
  ok('打开目录后列出全部 json：正常关卡 + 错误文件均显示');

  await clickByText(page, '.level-row .level-name', 'notes.json');
  await page.waitForSelector('#confirmDialog.open', { timeout: 5000 });
  const alertTitle = await page.$eval('#confirmTitle', el => el.textContent);
  if (!alertTitle.includes('无法读取')) throw new Error(`错误提示不正确：${alertTitle}`);
  await page.click('#confirmPrimaryBtn');
  ok('点击错误文件弹出加载错误提示');

  await clickByText(page, '.level-row .level-name', 'Level_4.json');
  await page.waitForFunction(() => document.getElementById('levelName').value === 'Level_4');
  ok('点击 Level_4.json 正常加载进入编辑器');

  // ---- 2. 保存回写仍为游戏格式 ----
  await page.click('#saveCurrentBtn');
  await waitForText(page, '#dirtyText', '已保存');
  ok('保存当前关卡成功');

  // ---- 3. 新建项目（父目录 + 名称） ----
  const parent = path.join(os.tmpdir(), 'level-e2e-parent').replace(/\\/g, '/');
  const projectName = `E2E_${Date.now() % 10000}`;
  await page.evaluate(({ root, name }) => {
    document.getElementById('projectRootInput').value = root;
    document.getElementById('projectNameInput').value = name;
  }, { root: parent, name: projectName });
  await page.click('#createProjectBtn');
  await page.waitForSelector('#confirmDialog.open', { timeout: 5000 });
  await page.click('#confirmPrimaryBtn');
  await waitForText(page, '#headerProjectText', projectName);
  await waitForText(page, '#levelList', 'level_1_runtime.json');
  ok(`新建项目成功：${projectName}（自动放入模板关卡）`);

  await page.screenshot({ path: path.join(process.cwd(), '.editor-logs', 'e2e-final.png') });
  console.log(`\nE2E 全部通过（${step} 项）。截图：.editor-logs/e2e-final.png`);
} finally {
  await browser.close();
}

if (errors.length) {
  console.error('\n页面 JS 错误：');
  for (const message of errors.slice(0, 20)) console.error('  ' + message);
  process.exitCode = 1;
}
