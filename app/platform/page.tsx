import ControlWorkspace from '@/components/platform/ControlWorkspace';
export const dynamic='force-dynamic';
export default function Page(){
 if(process.env.CARGOPILOT_CONTROL_WEB_ENABLED!=='true')return <main className="p-8">Platform onboarding is unavailable.</main>;
 return <ControlWorkspace/>;
}
