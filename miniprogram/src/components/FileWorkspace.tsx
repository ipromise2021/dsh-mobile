import {Button, ScrollView, Text, View} from '@tarojs/components'
import type {AppSnapshot} from '../store/app-store'
import {canPreviewInline, fileKind, presentSize, safeExtension} from '../domain/files'
import {formatHunk, summarizeDiffStats} from '../domain/diff'
import './FileWorkspace.scss'

export interface FileWorkspaceActions {
  openDirectory(path: string): void
  openFile(path: string): void
  openDiff(index: number): void
  closeDiff(): void
  close(): void
}

function breadcrumbs(path: string): {label: string; path: string}[] {
  const parts = path.split('/').filter(Boolean)
  const items = [{label: '根目录', path: ''}]
  let accumulated = ''
  for (const part of parts) {
    accumulated = accumulated ? `${accumulated}/${part}` : part
    items.push({label: part, path: accumulated})
  }
  return items
}

function DiffPanel({snapshot, actions}: {snapshot: AppSnapshot; actions: FileWorkspaceActions}) {
  const diff = snapshot.activeDiff
  if (snapshot.diffLoading) {
    return <View className='diff-loading'>正在读取 diff…</View>
  }
  if (snapshot.diffError) {
    const index = snapshot.activeDiffIndex
    return <View className='diff-state'>
      <View className='diff-state-title'>读取改动失败</View>
      <View className='diff-state-text'>{snapshot.diffError}</View>
      {index !== null && <Button className='diff-back' onClick={() => actions.openDiff(index)}>重试</Button>}
      <Button className='diff-back' onClick={actions.closeDiff}>返回文件清单</Button>
    </View>
  }
  if (!diff) return null
  if (diff.kind === 'binary') {
    return <View className='diff-state'>
      <View className='diff-state-title'>二进制文件</View>
      <View className='diff-state-text'>{diff.display} 不支持文本 diff 预览。</View>
      <Button className='diff-back' onClick={actions.closeDiff}>返回文件清单</Button>
    </View>
  }
  if (diff.kind === 'oversized') {
    return <View className='diff-state'>
      <View className='diff-state-title'>文件过大</View>
      <View className='diff-state-text'>{diff.display} 超出 diff 预算，请在电脑上查看。</View>
      <Button className='diff-back' onClick={actions.closeDiff}>返回文件清单</Button>
    </View>
  }
  const textDiff = diff.kind === 'text' ? diff : null
  if (!textDiff) return null
  const stats = summarizeDiffStats(textDiff)
  return <View className='diff-panel'>
    <View className='diff-header'>
      <View className='diff-title'>{textDiff.display}</View>
      <View className='diff-stats'>
        <Text className='diff-added'>+{stats.added}</Text>
        <Text className='diff-deleted'>-{stats.deleted}</Text>
      </View>
    </View>
    <View className='diff-flags'>
      {textDiff.before ? <Text className='diff-flag'>修改前存在</Text> : <Text className='diff-flag'>新增文件</Text>}
      {textDiff.coarse ? <Text className='diff-flag warn'>比较超时，按整段替换展示</Text> : null}
    </View>
    {textDiff.hunks.map((hunk, hunkIndex) =>
      <View key={hunkIndex} className='diff-hunk'>
        <View className='hunk-header'>@@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@</View>
        {formatHunk(hunk, hunkIndex).map(row =>
          <View key={row.key} className={`diff-row ${row.kind}`}>
            <Text className='diff-line-no'>{row.oldLine ?? ''}</Text>
            <Text className='diff-line-no'>{row.newLine ?? ''}</Text>
            <Text className='diff-mark'>
              {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : row.kind === 'annotation' ? '\\' : ' '}
            </Text>
            <Text className='diff-text'>{row.kind === 'annotation' ? row.text : row.text}</Text>
          </View>)}
      </View>)}
    <Button className='diff-back' onClick={actions.closeDiff}>返回文件清单</Button>
  </View>
}

export default function FileWorkspace({snapshot, actions}: {
  snapshot: AppSnapshot
  actions: FileWorkspaceActions
}) {
  const crumbs = breadcrumbs(snapshot.filesPath)
  const changes = snapshot.changes
  const diffOpen = snapshot.activeDiffIndex !== null

  return <View className='sheet-mask' onClick={actions.close}>
    <View className='sheet-surface file-sheet' onClick={event => event.stopPropagation()}>
      <View className='sheet-handle' />
      <View className='file-sheet-head'>
        <View className='sheet-title'>{diffOpen ? '文件改动' : '工作区文件'}</View>
        <Button className='file-close' onClick={actions.close}>完成</Button>
      </View>

      {diffOpen
        ? <ScrollView scrollY scrollX className='file-scroll'>
          <DiffPanel snapshot={snapshot} actions={actions} />
        </ScrollView>
        : <ScrollView scrollY className='file-scroll'>
          {changes && changes.files.length > 0 &&
            <View className='changes-block'>
              <View className='changes-title'>本轮改动 · {changes.total} 个文件</View>
              <View className='changes-stats'>
                <Text className='diff-added'>+{changes.added}</Text>
                <Text className='diff-deleted'>-{changes.deleted}</Text>
              </View>
              {changes.files.map(file =>
                <View key={file.path} className='change-row' onClick={() => actions.openDiff(file.originalIndex)}>
                  <View className='change-main'>
                    <View className='change-path'>{file.display}</View>
                    <View className='change-meta'>
                      {file.binary ? '二进制' : `${file.added} 增 / ${file.deleted} 删`}
                      {file.oversized ? ' · 过大' : ''}
                    </View>
                  </View>
                  <Text className='chevron'>›</Text>
                </View>)}
            </View>}

          <View className='crumbs'>
            {crumbs.map(crumb =>
              <Text key={crumb.path} className='crumb'
                onClick={() => actions.openDirectory(crumb.path)}>{crumb.label} / </Text>)}
          </View>

          {snapshot.files.length === 0
            ? <View className='empty-state'>当前目录没有文件</View>
            : snapshot.files.map(entry =>
              <View key={entry.path} className='file-row'
                onClick={() => entry.isDirectory ? actions.openDirectory(entry.path) : actions.openFile(entry.path)}>
                <View className={`file-icon kind-${entry.isDirectory ? 'dir' : fileKind(entry.name)}`}>
                  {entry.isDirectory ? '▣' : safeExtension(entry.name).slice(0, 3).toUpperCase() || '·'}
                </View>
                <View className='file-main'>
                  <View className='file-name'>{entry.name}</View>
                  <View className='file-meta'>
                    {entry.isDirectory ? '文件夹' : presentSize(entry.bytes)}
                    {!entry.isDirectory && !canPreviewInline(fileKind(entry.name)) ? ' · 需下载查看' : ''}
                  </View>
                </View>
                <Text className='chevron'>›</Text>
              </View>)}
        </ScrollView>}
    </View>
  </View>
}
