import { zodResolver } from '@hookform/resolvers/zod';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthForm, Credentials } from '../features/auth';

export const Route = createFileRoute('/')({
  beforeLoad: async ({ context: { api, queryClient } }) => {
    if (await queryClient.fetchQuery(api.session)) throw redirect({ to: '/tasks' });
  },
  component: Login,
});
function Login() {
  const [register, setRegister] = useState(false);
  const [visible, setVisible] = useState(false);
  const form = useForm({ resolver: zodResolver(Credentials) });
  const submit = form.handleSubmit(async (values) => {
    try {
      const { authenticate } = await import('../api/auth');
      await authenticate(register, values);
      window.location.replace('/tasks');
    } catch {
      form.setError('root', {
        message: register
          ? 'Could not create an account. Check your details.'
          : 'Could not sign in. Check your email and password.',
      });
    }
  });
  return (
    <AuthForm
      form={form}
      register={register}
      visible={visible}
      togglePassword={() => setVisible(!visible)}
      toggleMode={() => {
        form.clearErrors();
        setRegister(!register);
        setVisible(false);
      }}
      submit={() => {
        void submit();
      }}
    />
  );
}
