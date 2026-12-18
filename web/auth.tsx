import { Label } from '@/components/ui/label'
import { useState, type MouseEvent } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { createAuthClient } from 'better-auth/react'
import { ChevronsUpDown, CircleUserRound, Eye, EyeOff, LogOut } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import './auth.css'

export const authClient = createAuthClient()

const credentials = z.object({
  email: z.string().trim().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(1, 'Enter your password.')
})
const registration = credentials.extend({
  password: z.string().min(8, 'Use at least 8 characters.').max(128, 'Use up to 128 characters.')
})

export function AuthPage() {
  const [creating, setCreating] = useState(false)
  const [visible, setVisible] = useState(false)
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    setError,
    formState: { errors, isSubmitting }
  } = useForm<z.infer<typeof credentials>>({
    resolver: zodResolver(creating ? registration : credentials)
  })

  function switchMode(event: MouseEvent<HTMLButtonElement>) {
    setCreating(!creating)
    setVisible(false)
    reset({ email: getValues('email'), password: '' }, { keepFieldsRef: true })
    event.currentTarget.form?.querySelector<HTMLInputElement>('#auth-email')?.focus()
  }

  const submit = handleSubmit(async ({ email, password }) => {
    try {
      const { error } = creating
        ? await authClient.signUp.email({ email, password, name: email.split('@')[0] })
        : await authClient.signIn.email({ email, password })
      if (error) {
        setError('root', {
          message:
            error.status === 429
              ? 'Too many attempts. Please wait a moment and try again.'
              : error.message || 'Something went wrong. Please try again.'
        })
      }
    } catch {
      setError('root', { message: 'Could not reach Fracta. Check your connection and try again.' })
    }
  })

  const title = creating ? 'Create account' : 'Sign in'
  return (
    <main className="auth-page">
      <form aria-labelledby="auth-title" noValidate onSubmit={submit}>
        <div className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path fill="currentColor" d="M0 28 7.5 15 15 28ZM8.5 13.5 16 .5l7.5 13ZM17 28l7.5-13L32 28Z" />
          </svg>
          FRACTA
        </div>
        <h1 id="auth-title" aria-live="polite">
          {title}
        </h1>
        <div className="auth-field">
          <Label htmlFor="auth-email">Email</Label>
          <Input
            {...register('email')}
            id="auth-email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            readOnly={isSubmitting}
            aria-invalid={!!errors.email}
            aria-describedby={errors.email && 'email-error'}
          />
          {errors.email && (
            <p id="email-error" role="alert">
              {errors.email.message}
            </p>
          )}
        </div>
        <div className="auth-field">
          <Label htmlFor="auth-password">Password</Label>
          <div className="auth-password">
            <Input
              {...register('password')}
              id="auth-password"
              type={visible ? 'text' : 'password'}
              autoComplete={creating ? 'new-password' : 'current-password'}
              required
              readOnly={isSubmitting}
              aria-invalid={!!errors.password}
              aria-describedby={errors.password || creating ? 'password-hint' : undefined}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </Button>
          </div>
          {errors.password ? (
            <p id="password-hint" role="alert">
              {errors.password.message}
            </p>
          ) : creating ? (
            <p id="password-hint" className="hint">
              Use at least 8 characters.
            </p>
          ) : null}
        </div>
        {errors.root && <p role="alert">{errors.root.message}</p>}
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? (creating ? 'Creating account…' : 'Signing in…') : title}
        </Button>
        <p className="auth-switch">
          {creating ? 'Already have an account?' : 'New to Fracta?'}{' '}
          <Button type="button" variant="link" size="sm" onClick={switchMode} disabled={isSubmitting}>
            {creating ? 'Sign in' : 'Create account'}
          </Button>
        </p>
      </form>
    </main>
  )
}

export function AccountMenu({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'pending' | 'error'>('idle')

  async function signOut() {
    setState('pending')
    try {
      await authClient.signOut({ fetchOptions: { throw: true } })
      window.location.replace('/')
    } catch {
      setState('error')
    }
  }

  return (
    <div className="account-menu">
      <DropdownMenu>
        <DropdownMenuTrigger className="nav-row" disabled={state === 'pending'} title={email}>
          <CircleUserRound />
          <span className="truncate">{state === 'pending' ? 'Signing out…' : email}</span>
          <ChevronsUpDown className="ml-auto" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          <DropdownMenuItem onSelect={signOut}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {state === 'error' && <p role="alert">Could not sign out. Please try again.</p>}
    </div>
  )
}
