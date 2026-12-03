import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSapImportJob } from '@/lib/sap/sapEtlJobService';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { logOnlyRoleCheck, ROLES_RETURNS_SAP } from '@/shared/authz/roleGuard';
import { ValidationException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  fileName: z.string().trim().min(1).max(240),
  fileSize: z.number().int().positive(),
});

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if (auth instanceof NextResponse) return auth;
  const denied = await logOnlyRoleCheck(request, ROLES_RETURNS_SAP, {
    module: 'sap',
    action: 'import-jobs-prepare',
  });
  if (denied) return denied;

  const supabase = getSupabaseServerClient();

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'JSON inválido.' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'Indique fileName y fileSize válidos.' },
      { status: 400 }
    );
  }

  const userName =
    (typeof auth.user.user_metadata?.full_name === 'string' && auth.user.user_metadata.full_name) ||
    auth.user.email ||
    'Usuario Activo';

  try {
    const { job, upload } = await createSapImportJob(supabase, {
      userId: auth.user.id,
      userName,
      fileName: parsed.data.fileName,
      fileSize: parsed.data.fileSize,
    });
    return NextResponse.json({
      success: true,
      job: { id: job.id, storage_bucket: job.storage_bucket, storage_path: job.storage_path },
      upload,
    });
  } catch (err) {
    if (err instanceof ValidationException) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    const message = err instanceof Error ? err.message : 'No se pudo preparar la subida SAP';
    console.error('[sap/import-jobs/prepare]', message, err);
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}