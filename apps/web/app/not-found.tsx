import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="relative flex min-h-dvh flex-col justify-center px-5 py-16">
      <div className="relative mx-auto w-full max-w-xl">
        <Link
          href="/dashboard"
          className="inline-flex rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          <Wordmark />
        </Link>
        <p className="num mt-10 text-6xl leading-none font-medium">404</p>
        <h1 className="type-h3 mt-5">There is nothing at this address.</h1>
        <div className="mt-8">
          <Button asChild>
            <Link href="/dashboard">Back to the dashboard</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
