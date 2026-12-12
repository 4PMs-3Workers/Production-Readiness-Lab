import { Support } from '@/features/support/support';
import { isMockMode } from '@/lib/application-mode';
export default function Page() {
  return isMockMode() ? <p>Chuyển sang chế độ API để gửi đề nghị.</p> : <Support />;
}
