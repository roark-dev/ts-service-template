import { Tabs as Primitive } from 'radix-ui';
import type { ComponentProps } from 'react';

export const Tabs = Primitive.Root;
export const TabsContent = Primitive.Content;
export function TabsList(props: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List className="inline-flex gap-1 rounded-lg bg-muted p-1" {...props} />;
}
export function TabsTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      className="h-control-sm rounded-md px-control-x text-sm font-medium text-muted-foreground capitalize focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-raised"
      {...props}
    />
  );
}
