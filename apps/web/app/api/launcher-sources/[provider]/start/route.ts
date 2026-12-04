import { startSource } from '@/lib/launcher/oauth';
export async function POST(request:Request,context:{params:Promise<{provider:string}>}) {
  return startSource(request,(await context.params).provider);
}
