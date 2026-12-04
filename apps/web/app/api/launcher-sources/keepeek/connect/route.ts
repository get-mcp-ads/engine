import { connectKeepeek } from '@/lib/launcher/keepeek';
export async function POST(request: Request) {
  return connectKeepeek(request);
}
