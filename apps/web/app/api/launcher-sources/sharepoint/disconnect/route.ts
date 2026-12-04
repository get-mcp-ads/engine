import { disconnectComposioSource } from '@/lib/launcher/composio-drive';
export async function POST(request: Request) {
  return disconnectComposioSource(request, 'sharepoint');
}
