import {Button, ScrollView, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {inlineSegments, parseMarkdown, type MarkdownBlock} from '../domain/markdown'
import AppIcon from './AppIcon'
import './MarkdownMessage.scss'

function copyCode(code: string) {
  void Taro.setClipboardData({
    data: code,
    success: () => { void Taro.showToast({title: '已复制代码', icon: 'none'}) },
  })
}

function Inline({text}: {text: string}) {
  return <>{inlineSegments(text).map((segment, index) => {
    if (segment.type === 'strong') return <Text key={index} className='md-strong'>{segment.text}</Text>
    if (segment.type === 'em') return <Text key={index} className='md-em'>{segment.text}</Text>
    if (segment.type === 'code') return <Text key={index} className='md-inline-code'>{segment.text}</Text>
    return <Text key={index}>{segment.text}</Text>
  })}</>
}

function Block({block}: {block: MarkdownBlock}) {
  if (block.type === 'heading') {
    return <View className={`md-heading md-h${block.level}`}><Inline text={block.text} /></View>
  }
  if (block.type === 'list') {
    return <View className='md-list'>{block.items.map((item, index) =>
      <View key={index} className='md-list-item'>
        <Text className='md-bullet'>{block.ordered ? `${index + 1}.` : '·'}</Text>
        <View className='md-list-text'><Inline text={item} /></View>
      </View>)}</View>
  }
  if (block.type === 'quote') {
    return <View className='md-quote'><Inline text={block.text} /></View>
  }
  if (block.type === 'code') {
    return <View className='md-code'>
      <View className='md-code-head'>
        <Text className='md-code-language'>{block.language ? block.language.toUpperCase() : 'CODE'}</Text>
        <Button className='md-code-copy' onClick={() => copyCode(block.code)}>
          <AppIcon name='copy' className='md-code-copy-icon' />
          <Text>复制</Text>
        </Button>
      </View>
      <ScrollView className='md-code-scroll' scrollX>
        <Text className='md-code-text' userSelect>{block.code}</Text>
      </ScrollView>
    </View>
  }
  return <View className='md-paragraph'><Inline text={block.text} /></View>
}

export default function MarkdownMessage({text}: {text: string}) {
  const blocks = parseMarkdown(text)
  return <View className='md-root'>{blocks.map((block, index) =>
    <Block key={index} block={block} />)}</View>
}
