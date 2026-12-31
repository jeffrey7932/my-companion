'use client';
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card w-full max-w-md text-center">
        <h1 className="text-xl font-semibold">Something broke loading this page</h1>
        <p className="mt-2 text-sm text-zinc-400">Your account and chats are saved. Reload to try again.</p>
        <button className="btn btn-primary mt-4 w-full" onClick={() => location.reload()}>Reload</button>
        <button className="btn btn-ghost mt-2 w-full" onClick={() => reset()}>Try again</button>
      </div>
    </main>
  );
}
