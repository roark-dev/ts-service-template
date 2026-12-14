import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';
import { Brand } from '../../../components/Brand';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import type { Credentials } from '../logic/form';

interface Props {
  form: UseFormReturn<z.infer<typeof Credentials>>;
  register: boolean;
  toggleMode: () => void;
  visible: boolean;
  togglePassword: () => void;
  submit: () => void;
}
function SubmitLabel({ busy, register }: { busy: boolean; register: boolean }) {
  if (busy) return 'Please wait…';
  return register ? 'Create account' : 'Sign in';
}
export function AuthForm({ form, register, toggleMode, visible, togglePassword, submit }: Props) {
  const { errors, isSubmitting } = form.formState;
  return (
    <main className="grid min-h-dvh p-4 md:grid-cols-2">
      <div className="relative hidden overflow-hidden rounded-2xl md:block">
        <img alt="" className="absolute size-full object-cover" src="/ridge.svg" />
        <div className="absolute top-10 left-10 text-ink">
          <Brand />
        </div>
      </div>
      <div className="flex flex-col justify-center px-4 py-16 md:px-10">
        <section className="mx-auto w-full max-w-sm">
          <div className="mb-12 md:hidden">
            <Brand />
          </div>
          <h1 className="text-4xl font-semibold tracking-tight">
            {register ? 'Create an account' : 'Welcome back'}
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            {register
              ? 'Create a private space for your tasks.'
              : 'Sign in to your Ridgeline workspace.'}
          </p>
          <form
            className="mt-9 space-y-5"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="email">
                Email address
              </label>
              <div className="relative">
                <Mail
                  aria-hidden="true"
                  className="absolute top-4 left-4 size-4 text-muted-foreground"
                />
                <Input
                  id="email"
                  className="pl-11"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  aria-invalid={!!errors.email}
                  aria-describedby="email-error"
                  {...form.register('email')}
                />
              </div>
              <p id="email-error" role="alert" className="text-sm text-destructive">
                {errors.email?.message}
              </p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="password">
                Password
              </label>
              <div className="relative">
                <LockKeyhole
                  aria-hidden="true"
                  className="absolute top-4 left-4 size-4 text-muted-foreground"
                />
                <Input
                  id="password"
                  className="px-11"
                  type={visible ? 'text' : 'password'}
                  placeholder={register ? 'At least 8 characters' : 'Enter your password'}
                  autoComplete={register ? 'new-password' : 'current-password'}
                  aria-invalid={!!errors.password}
                  aria-describedby="password-error"
                  {...form.register('password')}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute top-1 right-1"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={togglePassword}
                >
                  {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                </Button>
              </div>
              <p id="password-error" role="alert" className="text-sm text-destructive">
                {errors.password?.message}
              </p>
            </div>
            {errors.root && (
              <p role="alert" className="text-sm text-destructive">
                {errors.root.message}
              </p>
            )}
            <Button className="mt-2 h-12 w-full" disabled={isSubmitting}>
              <SubmitLabel busy={isSubmitting} register={register} />
              <ArrowRight size={17} />
            </Button>
          </form>
          <p className="mt-7 text-center text-sm text-muted-foreground">
            {register ? 'Already have an account?' : 'New to Ridgeline?'}{' '}
            <Button disabled={isSubmitting} variant="link" size="inline" onClick={toggleMode}>
              {register ? 'Sign in' : 'Create an account'}
            </Button>
          </p>
        </section>
      </div>
    </main>
  );
}
