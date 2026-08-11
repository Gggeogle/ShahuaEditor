/**
 * 命令行全项目校验：
 *   npm run validate -- <项目目录>
 * 默认校验 sample-project。
 */
import path from 'node:path';
import { ProjectService } from '../src/server/services/project-service';

async function main(): Promise<void> {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('sample-project');
  const projects = new ProjectService(path.resolve('.cache'));
  await projects.openProject(root);
  const report = await projects.validateProject();
  console.log(`项目：${root}`);
  if (report.valid) {
    console.log('校验通过 ✓');
  } else {
    console.log('校验未通过 ✗');
    for (const issue of report.issues) console.log(`  - ${issue}`);
    process.exitCode = 1;
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
