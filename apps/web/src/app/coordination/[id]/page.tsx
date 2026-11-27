import CoordinationDesk from "@/components/connect/CoordinationDesk";

export default async function CommunityCoordinationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CoordinationDesk key={id} groupId={id} />;
}
