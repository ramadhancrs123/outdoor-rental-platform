import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock3, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  decideAssistantActionProposal,
  listAssistantActionProposals,
  type AssistantActionProposal,
} from "./service";

function labelStatus(status: AssistantActionProposal["status"]) {
  const labels: Record<AssistantActionProposal["status"], string> = {
    pending_approval: "Menunggu keputusan",
    approved: "Disetujui",
    rejected: "Ditolak",
    expired: "Kedaluwarsa",
    executing: "Diproses",
    executed: "Selesai",
    failed: "Gagal",
    stale: "Data berubah",
    cancelled: "Dibatalkan",
  };
  return labels[status] ?? status;
}

function formatExpiry(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu kedaluwarsa tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(date);
}

export function AssistantActionProposalsPanel({ usahaId }: { usahaId: string }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["akasha-assistant", "action-proposals", usahaId],
    queryFn: () => listAssistantActionProposals(usahaId, { status: "pending_approval", limit: 10 }),
    enabled: Boolean(usahaId),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
  const decide = useMutation({
    mutationFn: ({ proposalId, decision }: { proposalId: string; decision: "approve" | "reject" }) =>
      decideAssistantActionProposal(usahaId, proposalId, decision),
    onSuccess: async (result) => {
      toast.success(result.status === "approved" ? "Proposal disetujui." : "Proposal ditolak.");
      await queryClient.invalidateQueries({ queryKey: ["akasha-assistant", "action-proposals", usahaId] });
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : "Keputusan proposal gagal disimpan."),
  });

  if (!usahaId || query.isLoading || query.isError || !query.data?.proposals.length) return null;

  return (
    <Card className="mx-3 mb-3 max-h-[34vh] shrink-0 overflow-hidden border-amber-500/25 shadow-sm">
      <CardHeader className="flex grid-cols-[1fr_auto] items-center gap-2 px-3 py-2">
        <CardTitle className="flex items-center gap-2 text-xs">
          <ShieldAlert className="size-3.5 text-amber-600" />
          Proposal tindakan admin
          <Badge variant="outline" className="h-5 px-1.5 text-[9px]">{query.data.proposals.length}</Badge>
        </CardTitle>
        <span className="text-[9px] text-muted-foreground">Tidak mengubah data bisnis</span>
      </CardHeader>
      <CardContent className="space-y-2 overflow-y-auto px-3 pb-3">
        {query.data.proposals.map((proposal) => (
          <div key={proposal.proposal_id} className="rounded-lg border bg-background p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p className="text-[11px] font-semibold">{proposal.title}</p>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="h-5 px-1.5 text-[9px]">{proposal.risk_class}</Badge>
                <Badge variant="secondary" className="h-5 px-1.5 text-[9px]">{labelStatus(proposal.status)}</Badge>
              </div>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{proposal.summary}</p>
            <p className="mt-1 text-[9px] text-muted-foreground">Alasan: {proposal.reason}</p>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[9px] text-muted-foreground"><Clock3 className="size-3" /> Berlaku sampai {formatExpiry(proposal.expires_at)}</span>
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-[10px]" disabled={decide.isPending} onClick={() => {
                  if (window.confirm("Tolak proposal ini?")) decide.mutate({ proposalId: proposal.proposal_id, decision: "reject" });
                }}><X className="size-3" /> Tolak</Button>
                <Button type="button" size="sm" className="h-7 gap-1 px-2 text-[10px]" disabled={decide.isPending} onClick={() => {
                  if (window.confirm(proposal.risk_class === "R4"
                    ? "Setujui proposal ini? Persetujuan R4 tetap memerlukan admin kedua dan tidak langsung mengubah data bisnis."
                    : "Setujui proposal ini? Persetujuan hanya mencatat keputusan, tidak menjalankan perubahan data bisnis.")) {
                    decide.mutate({ proposalId: proposal.proposal_id, decision: "approve" });
                  }
                }}><Check className="size-3" /> Setujui</Button>
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
