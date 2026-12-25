import { TwiggyApp } from '@/components/twiggy-app'

export default async function RoutedPage({ params }: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await params
  return <TwiggyApp route={segments.join('/')} />
}
