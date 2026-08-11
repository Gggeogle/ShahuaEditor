/**
 * 临时排查：多策略压力测试报错复现（临时脚本）。
 *   node scripts/e2e-batch-repro.mjs [baseUrl]
 */
import puppeteer from 'puppeteer-core';

const baseUrl = process.argv[2] || 'http://localhost:8786';
const edgePath = process.env.EDGE_PATH
  || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const browser = await puppeteer.launch({
  executablePath: edgePath,
  headless: true,
  args: ['--disable-gpu', '--no-first-run']
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1680, height: 2200 });
  const logs = [];
  page.on('console', message => logs.push(`[console.${message.type()}] ${message.text()}`));
  page.on('pageerror', error => logs.push(`[pageerror] ${error.message}`));
  page.on('workercreated', worker => {
    worker.on('console', message => logs.push(`[worker.console.${message.type()}] ${message.text()}`));
    worker.on('error', error => logs.push(`[worker.error] ${error.message}`));
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise(resolve => setTimeout(resolve, 4000));
  const state = await page.evaluate(() => ({
    ready: document.getElementById('appReady')?.textContent,
    title: document.title,
    hasScript: Boolean(document.querySelector('script[type="module"]')),
    status: document.getElementById('statusText')?.textContent
  }));
  console.log('page state:', JSON.stringify(state));
  console.log('--- console logs ---');
  for (const line of logs.slice(-20)) console.log(line);
  if (state.ready !== 'ready') throw new Error('页面未就绪');

  // 确认 worker 资源可访问
  const workerAssets = await page.evaluate(async () => {
    const names = ['batch-analysis.worker-CuvoGv7F.js'];
    const results = {};
    for (const name of names) {
      const res = await fetch(`/assets/${name}`);
      results[name] = { ok: res.ok, status: res.status };
    }
    return results;
  });
  console.log('worker assets:', JSON.stringify(workerAssets));

  // 降低测试量以快速跑完
  await page.evaluate(() => {
    document.getElementById('batchRunsPerStrategy').value = '5';
    document.getElementById('batchMaxSteps').value = '100';
    document.getElementById('batchRunsPerStrategy').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('batchMaxSteps').dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('#runBatchAnalysisBtn');

  // 正常路径：等待结果表格出现
  await page.waitForFunction(() => {
    const el = document.getElementById('batchTotalRuns');
    return el && /^\d+$/.test(el.textContent.trim()) && Number(el.textContent) > 0;
  }, { timeout: 40000 });
  const runs = await page.$eval('#batchTotalRuns', el => el.textContent.trim());
  console.log('✓ 正常 Worker 路径成功，总运行次数 =', runs);

  // 降级路径：拦截 Worker 脚本请求，模拟 macOS 上 Worker 加载失败
  await page.setRequestInterception(true);
  let blocked = 0;
  page.on('request', request => {
    if (request.url().includes('batch-analysis.worker')) {
      blocked += 1;
      request.abort();
    } else {
      request.continue();
    }
  });
  await page.evaluate(() => {
    document.getElementById('batchTotalRuns').textContent = '0';
  });
  await page.click('#runBatchAnalysisBtn');
  await page.waitForFunction(() => {
    const status = document.getElementById('batchAnalysisStatus');
    const el = document.getElementById('batchTotalRuns');
    const ok = el && /^\d+$/.test(el.textContent.trim()) && Number(el.textContent) > 0;
    return ok && status.textContent.includes('主线程');
  }, { timeout: 60000 });
  const statusText = await page.$eval('#batchAnalysisStatus', el => el.textContent);
  const runs2 = await page.$eval('#batchTotalRuns', el => el.textContent.trim());
  console.log('✓ Worker 失败自动降级主线程成功，提示 =', statusText);
  console.log('✓ 降级后总运行次数 =', runs2, '（拦截 Worker 请求', blocked, '次）');
} finally {
  await browser.close();
}
