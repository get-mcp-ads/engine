import { finishSource } from '@/lib/launcher/oauth';
export async function GET(request:Request,context:{params:Promise<{provider:string}>}) {
  return finishSource(request,(await context.params).provider);
}
