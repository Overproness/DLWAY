import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { ForwardPassLanding } from "@/components/marketing/landing/ForwardPassLanding";

export default function Home() {
  return (
    <>
      <Navbar />
      <ForwardPassLanding />
      {/* Positioned so it paints above the landing's fixed scene layers. */}
      <div className="relative z-[2]">
        <Footer />
      </div>
    </>
  );
}
