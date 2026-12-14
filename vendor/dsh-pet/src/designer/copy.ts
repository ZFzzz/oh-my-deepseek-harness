/** Labels shared by the embedded and direct views. */
const zh = {
  title:'桌宠设计器', library:'作品库', unsaved:'未保存的作品', newLulu:'从 Lulu 新建', newLumei:'从 Lumei 新建',
  importWork:'导入作品', tempo:'预览速度', name:'作品名称', slot:'要编辑的动作', source:'使用素材',
  uploadMov:'配对透明 MOV', removeMov:'移除 MOV', movHint:'Mac 透明预览可配对同一动作的 HEVC-alpha MOV。', movReady:'已配对 HEVC MOV',
  'work-mov':'请选择包含 HEVC 视频的 QuickTime MOV。', upload:'替换为本地 WebM', rules:'自动触发', ruleHint:'在当前画面里单独出现或有同伴时，间隔到达后，在下一次自动选片时播放。',
  solo:'独处动作', pair:'同伴在场动作', interval:'间隔（秒）', off:'关闭', original:'模板原动作', custom:'已上传的 WebM',
  save:'保存作品', exportWork:'导出作品', surface:'显示位置', web:'应用内', desktop:'系统桌面', both:'应用内和桌面',
  apply:'应用为新宠物', retry:'重新加载', dirty:'有未保存的修改', saved:'已保存', applied:'已应用', existing:'此版本已应用',
  discard:'放弃当前未保存的修改？', loading:'正在加载…', working:'处理中…', previewError:'无法解码这段素材，请选择可播放的 WebM。',
  'work-format':'作品格式或版本无效。', 'work-name':'请输入 1 至 80 个字符的名称。', 'work-rate':'预览速度无效。',
  'work-action':'作品包含模板中不存在的动作。', 'work-rule':'请选择有效的动作，并输入 1 至 3600 的整数秒数。',
  'work-size':'每份作品的替换视频合计最多 6 MiB。', 'work-webm':'请选择 WebM 视频。', 'work-conflict':'其他窗口已保存新版。请先导出当前草稿，再重新打开作品。',
  'work-collision':'安装位置已被占用。请另存一份作品。', 'work-missing':'找不到这份作品。', 'request-error':'请求失败，请重试。',
  lulu:'噜噜', lumei:'噜妹', suffix:'的作品'
};
const en: typeof zh = {
  title:'Pet designer', library:'Work library', unsaved:'Unsaved work', newLulu:'New from Lulu', newLumei:'New from Lumei',
  importWork:'Import work', tempo:'Preview speed', name:'Work name', slot:'Action to edit', source:'Clip',
  uploadMov:'Pair alpha MOV', removeMov:'Remove MOV', movHint:'Pair the HEVC-alpha MOV of this clip for transparent playback on Mac.', movReady:'HEVC MOV paired',
  'work-mov':'Choose a QuickTime MOV containing HEVC video.', upload:'Replace with local WebM', rules:'Automatic triggers', ruleHint:'The next autonomous clip plays the selected action after the interval, depending on whether another pet is visible on the same surface.',
  solo:'Solo action', pair:'Companion present', interval:'Interval (seconds)', off:'Off', original:'Original clip', custom:'Uploaded WebM',
  save:'Save work', exportWork:'Export work', surface:'Display on', web:'App', desktop:'Desktop', both:'App and desktop',
  apply:'Apply as new pet', retry:'Reload', dirty:'Unsaved changes', saved:'Saved', applied:'Applied', existing:'This revision is already applied',
  discard:'Discard the current unsaved changes?', loading:'Loading…', working:'Working…', previewError:'Cannot decode this clip. Choose a playable WebM.',
  'work-format':'Invalid work format or version.', 'work-name':'Enter a name between 1 and 80 characters.', 'work-rate':'Invalid preview speed.',
  'work-action':'This action is missing from the template.', 'work-rule':'Select a valid action and an interval of 1–3600 whole seconds.',
  'work-size':'Replacement clips must total 6 MiB or less.', 'work-webm':'Choose a WebM video.', 'work-conflict':'A newer revision was saved. Export your draft before reopening this work.',
  'work-collision':'The destination already exists. Save a separate work.', 'work-missing':'Work could not be found.', 'request-error':'Request failed. Try again.',
  lulu:'Lulu', lumei:'Lumei', suffix:' work'
};
export function studioCopy(lang: string) { return lang.startsWith('zh') ? zh : en; }
